import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { t } from "./i18n";

// Updates for the desktop app, through the shell (src-tauri/src/updates.rs).
// Published "Stint vX.Y.Z" releases, plus the "PR #N test" builds of open pull
// requests and the wave's build when Test builds is on. The web demo never updates.

export const updatesAvailable = isTauri;

/** How often a Stint left open in the tray looks again. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * A test build: a pull request's, by its number, or "wave" for the wave's,
 * main plus every open pull request labelled "wave" (wave.yml).
 */
export type Test = number | "wave";

export type UpdateState =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "latest" }
  /**
   * `back`: installing the release takes a test build back to the release it
   * was made on. `why` says why a test build with Test builds on is offered
   * the release: its pull request is in it, or was closed without merging.
   */
  | { phase: "available"; version: string; test: Test | null; back: boolean; why?: "released" | "closed" }
  /** On a test build whose pull request, or wave, is still open, with no build on the newest release yet. */
  | { phase: "waiting"; test: Test; release: string | null }
  /** On a test build of `pr`, merged, before the release that ships it is out. */
  | { phase: "merged"; pr: number }
  /** `fraction` is null while the size is unknown. */
  | { phase: "downloading"; version: string; test: Test | null; fraction: number | null }
  | { phase: "installing"; version: string; test: Test | null }
  | { phase: "failed"; during: "check" | "install"; version?: string; test?: Test | null };

/**
 * The "PR #N test" pre-release of an open pull request, or the wave's. `prs`
 * holds the pull requests in it: its own, or the wave's; `title` is empty for
 * the wave. `before` is the newest release when the build was made before
 * it: only the installed build is listed then.
 */
export type TestBuild = {
  test: Test;
  prs: number[];
  title: string;
  version: string;
  built: string;
  before: string | null;
};

/** What update_test_builds reads from the releases. */
export type TestBuilds = {
  /** The newest release, null before the first. */
  release: string | null;
  /** Newest first. */
  builds: TestBuild[];
  /** Whether a release's notes list the pull request of the installed test build. */
  released: boolean;
  /**
   * Whether the wave's pre-release is up, even when its build is left out of
   * `builds`: it stays while any pull request carries the label.
   */
  wave: boolean;
};

/** How a pull request stands on GitHub (update_pull_state). */
export type PullState = "open" | "merged" | "closed";

/** What update_check found. */
export type Found = { version: string; notes: string; test: Test | null };

/**
 * The test build a version came from: the pull request of 1.4.4-pr.49.120,
 * "wave" for 1.4.4-wave.7, or null for a release.
 */
export function testOf(version: string): Test | null {
  if (/-wave\./.test(version)) return "wave";
  const m = /-pr\.(\d+)\./.exec(version);
  return m ? Number(m[1]) : null;
}

/**
 * Whether installing the release `version` takes Stint back from `current`: true
 * for the release a test build was made on (1.10.3 under 1.10.4-pr.75.3), false
 * for the one that ships it (1.10.4) and anything later.
 */
export function goesBack(version: string, current: string): boolean {
  // X.Y.Z only: a release sorts above its own test builds, so equal means not back.
  const core = (v: string) => v.split("-")[0].split(".").map(Number);
  const [a, b] = [core(version), core(current)];
  const i = a.findIndex((n, k) => n !== b[k]);
  return i !== -1 && a[i] < b[i];
}

/**
 * What a check asks once it has the list. `test` is the build update_check
 * looks at, null for the release: with Test builds on and on a test build,
 * its own while it has a build on the newest release (a newer one, if any).
 * On a release, the release: other test builds are installed from the list.
 * `pull` is the pull request to ask GitHub about, with Test builds on, only
 * when its build can't tell (gone, or made before the newest release) and no
 * release lists it. The wave has no pull request of its own to ask about,
 * but its pre-release stays up while any pull request carries the label, so
 * `known` says it is still open when its build was made before the newest
 * release (and is left out of the list unless installed); once its
 * pre-release is gone, the check looks at the release.
 */
export function whatToAsk(
  current: string,
  list: TestBuilds,
  testBuilds: boolean,
): { test: Test | null; pull: number | null; known?: PullState } {
  const test = testOf(current);
  const none = { test: null, pull: null };
  if (!testBuilds || test === null) return none;
  if (list.builds.some((b) => b.test === test && b.before === null)) return { test, pull: null };
  if (test === "wave") return list.wave ? { ...none, known: "open" } : none;
  return { test: null, pull: list.released ? null : test };
}

/**
 * Where a check leaves the card, from what it learned: what update_check found
 * (null when nothing, or not asked), and on a test build, the list and how its
 * pull request, or the wave, stands (when `whatToAsk` asked or knew).
 */
export function outcome(current: string, found: Found | null, list?: TestBuilds, pull?: PullState): UpdateState {
  const test = testOf(current);
  if (test !== null && pull === "open") return { phase: "waiting", test, release: list?.release ?? null };
  if (typeof test === "number" && pull === "merged") return { phase: "merged", pr: test };
  if (!found) return { phase: "latest" };
  const offer = { phase: "available", version: found.version, test: found.test } as const;
  if (test === null || found.test !== null) return { ...offer, back: false };
  // The release that ships the pull request is never a step back.
  if (list?.released) return { ...offer, back: false, why: "released" };
  const back = goesBack(found.version, current);
  return pull === "closed" ? { ...offer, back, why: "closed" } : { ...offer, back };
}

/** Something to install, as the card and the pill show it. */
export type Offer = Extract<UpdateState, { phase: "available" }>;

/** The card's words for an offer; on a test build they say what installing the release does to it. */
export function offerText(offer: Offer, current: string): string {
  const text = t().settings;
  const test = testOf(current);
  if (offer.test !== null) return text.updateAvailableTest(offer.test);
  if (test === null) return text.updateAvailable(offer.version);
  const release = offer.back ? text.updateBack(offer.version) : text.updateLeave(offer.version, test);
  // Only a pull request is in a release or closed, so the wave gets the release rule alone.
  if (test === "wave") return release;
  if (offer.why === "released") return text.updateInRelease(test, offer.version);
  return offer.why === "closed" ? `${text.updateClosed(test)} ${release}` : release;
}

/** The title bar pill's words for an offer. */
export function pillText(offer: Offer): string {
  const text = t().updatePill;
  if (offer.test !== null) return text.readyTest(offer.test);
  return offer.back ? text.back(offer.version) : text.ready(offer.version);
}

/** Opens a pull request's page on GitHub, to review or merge it, or for the wave, the list of its pull requests. */
export function openPullRequest(test: Test) {
  if (isTauri()) invoke("open_pull_request", { test }).catch(() => {});
}

type Progress = { event: "downloading"; data: { done: number; total: number | null } } | { event: "installing" };

export type Updater = {
  state: UpdateState;
  /** Stint's own version, once known. */
  current: string;
  /**
   * The open test builds made on the newest release, plus the installed one,
   * newest first, while Test builds is on (null until fetched).
   */
  tests: TestBuild[] | null;
  /** When a check last got an answer, null before the first. */
  checked: number | null;
  /** Whether a check is running, quiet ones too (the status says so only for the others). */
  checking: boolean;
  /**
   * Looks for an update and says what it found, listing the test builds again
   * while Test builds is on; installing waits for a click.
   */
  checkNow(): void;
  install(): void;
  /** Installs one particular test build. */
  installTest(test: Test): void;
};

/**
 * Keeps track of updates. With `auto` on it checks quietly when Stint opens and
 * every few hours, and only reports what it found: installing restarts Stint,
 * so that waits for a click.
 *
 * With `testBuilds` on, a check follows the build Stint is on (`whatToAsk`,
 * `outcome`): a newer build of the same pull request; once it has none on the
 * newest release, it waits for one while the pull request is open, waits for
 * the release once merged, and offers the release once that is out or the
 * pull request was closed. On the wave's build, a newer wave build; it waits
 * while the wave's build is older than the newest release, and offers the
 * release once the wave is gone. From a release, only newer releases. With it
 * off, a Stint on a test build is offered the release; the release notes still
 * say whether that release ships its pull request.
 */
export function useUpdater(auto: boolean, testBuilds: boolean): Updater {
  const [state, setState] = useState<UpdateState>({ phase: "idle" });
  const [current, setCurrent] = useState("");
  const [tests, setTests] = useState<TestBuild[] | null>(null);
  const [checked, setChecked] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);
  // Read by a running check, so a switch while it looks is not lost.
  const withTests = useRef(testBuilds);

  useEffect(() => {
    if (!isTauri()) return;
    import("@tauri-apps/api/app")
      .then((a) => a.getVersion())
      .then(setCurrent)
      .catch(() => {});
  }, []);

  const install = useCallback((version: string, test: Test | null) => {
    busy.current = true;
    setState({ phase: "downloading", version, test, fraction: null });
    const progress = new Channel<Progress>();
    progress.onmessage = (p) =>
      setState(
        p.event === "installing"
          ? { phase: "installing", version, test }
          : {
              phase: "downloading",
              version,
              test,
              fraction: p.data.total ? Math.min(1, p.data.done / p.data.total) : null,
            },
      );
    invoke("update_install", { progress }).catch(() => {
      busy.current = false;
      setState({ phase: "failed", during: "install", version, test });
    });
  }, []);

  /**
   * `quiet` checks don't show "Checking" and leave the card as it was when the
   * check fails; what they find shows as usual. `which` asks for that test
   * build and null for the release; otherwise Test builds decides.
   */
  const check = useCallback(
    async (quiet: boolean, thenInstall: boolean, which?: Test | null) => {
      if (!isTauri() || busy.current) return;
      busy.current = true;
      setChecking(true);
      if (!quiet) setState({ phase: "checking" });
      try {
        let found: Found | null;
        let list: TestBuilds | undefined;
        let pull: PullState | undefined;
        let asked: boolean;
        // Looks again if Test builds was switched meanwhile: what it found was for the other setting.
        do {
          asked = withTests.current;
          let test = which ?? null;
          list = undefined;
          pull = undefined;
          // On a test build the release notes say whether its pull request shipped, whatever Test builds says.
          if (which === undefined && (asked || testOf(current) !== null)) {
            list = await invoke<TestBuilds>("update_test_builds");
            if (asked && withTests.current) setTests(list.builds);
            const ask = whatToAsk(current, list, asked);
            test = ask.test;
            pull = ask.known;
            if (ask.pull !== null) pull = await invoke<PullState>("update_pull_state", { pr: ask.pull });
          }
          // An open or merged pull request, or a wave still open, has nothing to install yet.
          found = pull === "open" || pull === "merged" ? null : await invoke<Found | null>("update_check", { test });
        } while (which === undefined && asked !== withTests.current);
        busy.current = false;
        setChecked(Date.now());
        const next = outcome(current, found, list, pull);
        if (found && thenInstall) install(found.version, found.test);
        // This replaces an earlier offer too: the shell no longer holds it (its build may be gone).
        // A download started from that offer while a quiet check ran keeps its card.
        else setState((s) => (s.phase === "downloading" || s.phase === "installing" ? s : next));
      } catch {
        busy.current = false;
        if (!quiet) setState({ phase: "failed", during: "check" });
      } finally {
        setChecking(false);
      }
    },
    [install, current],
  );

  // Turning Test builds on lists them straight away; off forgets them, and
  // anything found under the other setting no longer applies. A check still
  // running looks again by itself, and a download keeps its card.
  useEffect(() => {
    withTests.current = testBuilds;
    if (!isTauri()) return;
    setState((s) =>
      s.phase === "checking" || s.phase === "downloading" || s.phase === "installing" ? s : { phase: "idle" },
    );
    if (!testBuilds) {
      setTests(null);
      return;
    }
    invoke<TestBuilds>("update_test_builds")
      .then((l) => setTests(l.builds))
      .catch(() => setTests([]));
  }, [testBuilds]);

  // Switching Test builds changes what a check finds, so it looks again then too.
  // What it offers depends on the build Stint is on, so it waits for the version.
  useEffect(() => {
    if (!auto || !current) return;
    void check(true, false);
    const id = setInterval(() => void check(true, false), RECHECK_MS);
    return () => clearInterval(id);
  }, [auto, testBuilds, current, check]);

  return {
    state,
    current,
    tests,
    checked,
    checking,
    checkNow: () => void check(false, false),
    install: () => {
      if (state.phase === "available") install(state.version, state.test);
      // The failed try used up what was found, and it may be gone by now, so look for it again.
      else if (state.phase === "failed" && state.during === "install") void check(false, true, state.test ?? null);
    },
    installTest: (test) => void check(false, true, test),
  };
}
