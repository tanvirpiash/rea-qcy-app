/**
 * Phone to watch and back: notifications, calls, SMS, media, find phone. Independent of how the
 * connection is managed: it only needs "the watch, if it can take commands now".
 */

import type { Repositories } from "../db/repositories";
import {
  MUSIC_CONTROL,
  PLAY_STATE,
  VENDOR_MESSAGE_TYPE,
  type WatchClient,
} from "../protocols/watch";
import type { AppSettings } from "../store/settingsModel";
import { useWatchStore } from "../store/watch";
import type { NativeBridge } from "./nativeBridge";
import type { WakeLocks } from "./wakeLocks";

const FIND_PHONE_TIMEOUT_MS = 30_000;
/** A send takes seconds at most, and stops waiting for the watch well inside this. */
const FORWARD_WAKE_LOCK_MS = 10_000;

export interface PhoneBridgeDeps {
  native: NativeBridge;
  apps: Repositories["notificationApps"];
  watch(): WatchClient | null;
  settings(): AppSettings;
  note(text: string): void;
  wake: WakeLocks;
}

interface CallEvent {
  state: string;
  number: string | null;
  contactName: string | null;
  wasRinging: boolean;
}

export class PhoneBridge {
  private appTypes = new Map<string, number>();
  private callTimer: ReturnType<typeof setTimeout> | null = null;
  private releaseCallDelay: (() => void) | null = null;
  private rejectedOnWatch = false;
  /** The watch was told of the ringing call, so it needs to hear that it ended. */
  private callOnWatch = false;
  private nowPlayingTimer: ReturnType<typeof setTimeout> | null = null;
  /** What this client last showed, so an unchanged state is not sent again. */
  private lastNowPlaying: { client: WatchClient; key: string } | null = null;

  constructor(private readonly deps: PhoneBridgeDeps) {}

  /** Native events. Once per process. */
  start(): void {
    const { addListener } = this.deps.native;
    addListener("notificationPosted", (e) =>
      this.onNotification(e.package, e.title, e.text, e.appLabel),
    );
    addListener("smsReceived", (e) => this.onSms(e.contactName ?? e.number, e.body));
    addListener("callState", (e) => this.onCall(e));
    addListener("mediaChanged", () => this.scheduleNowPlaying());
    addListener("volumeChanged", () => this.scheduleNowPlaying());
    addListener("findPhoneStopped", () => useWatchStore.setState({ findPhoneRinging: false }));
  }

  /** Requests coming from the watch. Once per client. */
  attach(client: WatchClient): void {
    client.on("findMyPhone", ({ ring }) => {
      this.onFindPhone(ring).catch(this.report("find phone"));
    });
    client.on("incomingCallOperation", ({ operation }) => {
      // 1 is hang up. 2 is mute: Android has no call for that outside the default dialer.
      if (operation === 1) this.endCall();
    });
    client.on("incomingCallReject", ({ number, content }) => {
      this.endCall();
      if (number && content) void this.deps.native.sms.send(number, content).catch(() => {});
    });
    client.on("musicDeviceControl", ({ control }) => {
      this.onMusicControl(control).catch(this.report("music control"));
    });
    // The watch asks: it may have lost what it showed, so it gets the state even if unchanged.
    client.on("musicAppStatus", () => this.refreshNowPlaying(true));
  }

  /** After the settings or the app list change. The filter runs natively, before JS is up. */
  async applyNotificationFilter(): Promise<void> {
    const apps = await this.deps.apps.list();
    this.appTypes = new Map(apps.map((a) => [a.package, a.appType]));
    const s = this.deps.settings();
    await this.deps.native.notifications
      .setFilter({
        enabled: s.notifyMessageSwitch,
        packages: apps.filter((a) => a.enabled).map((a) => a.package),
        allowOthers: s.notifyOthers,
      })
      .catch(() => {});
  }

  private report(what: string) {
    return (error: unknown) => this.deps.note(`${what} failed: ${String(error)}`);
  }

  /** These start with the screen off as often as not, and a send is many BLE packets. */
  private forward(what: string, send: (client: WatchClient) => Promise<unknown>): void {
    const client = this.deps.watch();
    if (!client) return;
    const release = this.deps.wake.acquire(FORWARD_WAKE_LOCK_MS);
    send(client).catch(this.report(what)).finally(release);
  }

  private onNotification(pkg: string, title: string, text: string, appLabel?: string | null): void {
    const type = this.appTypes.get(pkg) ?? VENDOR_MESSAGE_TYPE.other;
    const message = watchNotificationText(title, text, appLabel);
    // SMS has its own event: forwarding a messaging app's copy would show it twice.
    if (!message || type === VENDOR_MESSAGE_TYPE.sms) return;
    this.forward("notification", (client) =>
      client.sendMessage({ type, ...message, sourcePackage: pkg, vibrate: true }),
    );
  }

  private onSms(sender: string, body: string): void {
    if (!this.deps.settings().smsRemind) return;
    this.forward("sms", (client) =>
      client.sendMessage({
        type: VENDOR_MESSAGE_TYPE.sms,
        title: sender,
        content: body,
        sourcePackage: "",
        vibrate: true,
      }),
    );
  }

  private endCall(): void {
    this.rejectedOnWatch = true;
    void this.deps.native.calls.end().catch(() => false);
  }

  private clearCallDelay(): void {
    if (this.callTimer) clearTimeout(this.callTimer);
    this.callTimer = null;
    this.releaseCallDelay?.();
    this.releaseCallDelay = null;
  }

  private onCall(event: CallEvent): void {
    this.clearCallDelay();
    const s = this.deps.settings();
    const display = event.contactName ?? event.number ?? "Incoming call";
    if (event.state === "ringing") {
      this.rejectedOnWatch = false;
      if (!s.callRemind) return;
      const send = () => {
        this.callOnWatch = true;
        this.forward("call", (client) => client.notifyIncomingCall(display, event.number ?? ""));
      };
      if (s.callDelayEnabled) {
        const delayMs = s.callDelaySeconds * 1000;
        // The timer is held back too if the CPU sleeps, and this alert is the one that can't wait.
        this.releaseCallDelay = this.deps.wake.acquire(delayMs + FORWARD_WAKE_LOCK_MS);
        this.callTimer = setTimeout(() => {
          send();
          this.clearCallDelay();
        }, delayMs);
      } else {
        send();
      }
      return;
    }
    // Outgoing calls and calls answered before the delay ran out never reached the watch.
    if (this.callOnWatch) this.forward("call end", (client) => client.notifyHangup());
    this.callOnWatch = false;
    const missed = event.state === "idle" && event.wasRinging && !this.rejectedOnWatch;
    if (missed && s.callRemind) {
      this.forward("missed call", (client) => client.notifyMissedCall(display, event.number ?? ""));
    }
  }

  /** Players send a burst of changes for one track switch or volume press: they become one push. */
  private scheduleNowPlaying(): void {
    if (this.nowPlayingTimer) return;
    this.nowPlayingTimer = setTimeout(() => {
      this.nowPlayingTimer = null;
      this.refreshNowPlaying();
    }, NOW_PLAYING_COALESCE_MS);
  }

  private refreshNowPlaying(force = false): void {
    this.pushNowPlaying(force).catch(this.report("now playing"));
  }

  private async pushNowPlaying(force = false): Promise<void> {
    const client = this.deps.watch();
    if (!client) return;
    const { media } = this.deps.native;
    const session = media.getSession();
    const { volume, max } = media.getVolume();
    const info = {
      singer: session?.artist ?? "",
      song: session?.title ?? "",
      playState: media.isPlaying() ? PLAY_STATE.playing : PLAY_STATE.pause,
      maxVolume: max,
      currentVolume: volume,
    };
    // Half the pushes in the 2026-11-03 log repeated the one before. A new client is a new session.
    const key = JSON.stringify(info);
    const last = this.lastNowPlaying;
    if (!force && last?.client === client && last.key === key) return;
    this.lastNowPlaying = { client, key };
    await client.setMusicPlayInfo(info).catch((error: unknown) => {
      this.lastNowPlaying = null;
      this.report("now playing")(error);
    });
  }

  private async onMusicControl(control: number): Promise<void> {
    const { media } = this.deps.native;
    const { volume, max } = media.getVolume();
    const command = mediaCommandFor(control, media.isPlaying());
    if (command) await media.command(command);
    // The volume byte the watch sends is the one it showed before the press, so it adds nothing.
    else if (control === MUSIC_CONTROL.volumeUp) await media.setVolume(Math.min(max, volume + 1));
    else if (control === MUSIC_CONTROL.volumeDown) await media.setVolume(Math.max(0, volume - 1));
    else {
      // 100 comes each time the music screen opens: no action, just the current state.
      await this.pushNowPlaying(true);
      return;
    }
    await this.pushNowPlaying();
    // Players report their new state a moment after a command. Without this the watch can keep
    // the old icon until the next change.
    setTimeout(() => this.refreshNowPlaying(), MEDIA_SETTLE_MS);
  }

  private async onFindPhone(ring: boolean): Promise<void> {
    const { findPhone } = this.deps.native;
    const allowed = ring && this.deps.settings().findPhoneSwitch;
    useWatchStore.setState({ findPhoneRinging: allowed });
    if (allowed) await findPhone.start(FIND_PHONE_TIMEOUT_MS);
    else await findPhone.stop();
  }
}

const MEDIA_SETTLE_MS = 600;
const NOW_PLAYING_COALESCE_MS = 250;

/**
 * Notifications may carry only a title or only text. A missing title becomes the app's name, or the
 * text. A missing body repeats the title: every message the watch has been seen to take has both,
 * and what it does with no body is unknown. Null when there is nothing to show.
 */
export function watchNotificationText(
  title: string,
  text: string,
  appLabel?: string | null,
): { title: string; content: string } | null {
  const head = title.trim();
  const body = text.trim();
  if (!head && !body) return null;
  return { title: head || appLabel?.trim() || body, content: body ? text : head };
}

/**
 * The watch sends play or pause from the state it last knew, which goes stale when music is changed
 * from the buds or the phone. Its button is one toggle to the user, so it follows the real state.
 */
export function mediaCommandFor(
  control: number,
  playing: boolean,
): "play" | "pause" | "next" | "previous" | null {
  switch (control) {
    case MUSIC_CONTROL.play:
    case MUSIC_CONTROL.pause:
      return playing ? "pause" : "play";
    case MUSIC_CONTROL.next:
      return "next";
    case MUSIC_CONTROL.previous:
      return "previous";
    default:
      return null;
  }
}
