/** A deep link opens a screen with nothing behind it, where `router.back()` does nothing at all. */

export interface BackRouter {
  canGoBack(): boolean;
  back(): void;
  replace(href: "/"): void;
}

export function goBack(router: BackRouter): void {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}
