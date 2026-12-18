import { t } from "../i18n";
import { openPullRequest, pillText, testOf, type Updater } from "../updates";

/**
 * Beside the name while Stint runs a pull request's test build, or the wave's,
 * so it's never mistaken for a release. A click opens the pull request, to
 * merge it once it's good; on the wave, the list of its pull requests.
 */
export function TestTag({ current }: { current: string }) {
  const test = testOf(current);
  if (test === null) return null;
  const text = t().updatePill;
  return (
    <button type="button" className="test-tag" title={text.testHint(test)} onClick={() => openPullRequest(test)}>
      {text.test(test)}
      <span aria-hidden="true">↗</span>
    </button>
  );
}

/** Beside the name once the quiet check finds a new version; a click installs it. */
export function UpdatePill({ updater }: { updater: Updater }) {
  const { state } = updater;
  const text = t().updatePill;
  if (state.phase === "available") {
    return (
      <button type="button" className="update-pill" title={text.hint} onClick={updater.install}>
        {pillText(state)}
      </button>
    );
  }
  if (state.phase === "downloading" || state.phase === "installing") {
    const pct = state.phase === "downloading" && state.fraction !== null ? Math.round(state.fraction * 100) : null;
    return (
      <span className="update-pill busy" role="status">
        {text.updating(state.phase === "installing" ? 100 : pct)}
      </span>
    );
  }
  return null;
}
