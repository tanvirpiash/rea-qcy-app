import { describe, expect, test } from "bun:test";

import { goBack } from "../goBack";

const router = (canGoBack: boolean) => {
  const calls: string[] = [];
  return {
    calls,
    canGoBack: () => canGoBack,
    back: () => calls.push("back"),
    replace: (href: "/") => calls.push(href),
  };
};

describe("goBack", () => {
  test("pops when there is somewhere to go", () => {
    const r = router(true);
    goBack(r);
    expect(r.calls).toEqual(["back"]);
  });

  test("goes home when a deep link opened this screen first", () => {
    const r = router(false);
    goBack(r);
    expect(r.calls).toEqual(["/"]);
  });
});
