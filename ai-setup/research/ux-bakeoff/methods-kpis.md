# Better UI/UX from coding agents: methods, judging, metrics, adoption

Research date 2026-12. Target: Claude Code agent team, Next.js/Tailwind/shadcn, bake-off on a week calendar with date-range picker and proportional time blocks.

How to read the evidence:
- **A**: measured result on a near task. **B**: measured on a neighbouring task. **C**: vendor or practitioner report. **D**: reasoning, no direct source found.
- Numbers came from page fetches or search summaries, not a line-by-line reading of each paper. Check a figure in the source before quoting it outside the team. Many sources are preprints.
- "(memory)" marks a standard reference that was not re-fetched.

## 0. Read this first: what the bake-off can and cannot decide

One run per approach compares **four artifacts**, not four approaches. It can pick the UI the owner ships. It cannot show that an approach is better, because run-to-run variance is unmeasured. Agent evals need repeated trials ([Anthropic, demystifying evals](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)).

- **For the adoption decision: at least 3 runs per approach (5 is better), ideally on a second screen brief.**
- **Make one arm the baseline** (current designer → builder flow, no new technique). Without it "quality lift" is undefined.
- If only 4 runs are affordable: pick the UI now and mark every approach "provisional".

## 1. Methods that improve LLM-generated UI

| Method | What the evidence says | Grade | Cost | Verdict |
|---|---|---|---|---|
| **Render → screenshot → critique → revise** | With a vision critic, Sonnet 4.5 gained +4.9 / +5.8 / +6.1% after rounds 1/2/3 while tokens went from 6.4k to 131.6k. Keeping the *best* round gave +10.8%. Refinement without a critic gave +1.5% on the smaller model tested ([2604.05839](https://arxiv.org/html/2604.05839)). | A | ~10–20× tokens of one shot | **Yes. 1–2 rounds, 3 max. Keep the best round, not the last.** |
| Long unguided loops | Naive self-refinement peaked early then fell, sometimes below the first draft; on Design2Code all 15 GPT-5.2 rounds scored under round 0 ([2608.24138](https://arxiv.org/html/2608.24138)). | A | wasted | **No** |
| **Rubric-driven repair** | Rubric as repair context beat naive self-evolution (+2.22 vs +0.77 over direct generation, frontier models; human win rate 58–65%) at 1.6× cost per round ([2608.24138](https://arxiv.org/html/2608.24138)). Design-critique examples raised LLM UI feedback quality 55% ([UICrit](https://arxiv.org/abs/2407.08850)), still below human designers ([PerceptUI](https://arxiv.org/html/2606.05697)). | A/B | low–medium | **Yes, always** |
| **Separate generator and evaluator** | Anthropic: a calibrated, skeptical evaluator using Playwright on the live page improved frontend output over 5–15 rounds, then plateaued; a middle round was sometimes preferred. Self-evaluation is lenient ([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)). | C | high (hours per run) | **Yes for the critic.** Keep rounds far below 15 for product screens |
| Separate **designer and builder** roles | No head-to-head study found for front-end code. Adjacent multi-agent results are mixed: in [MAxPrototyper](https://arxiv.org/html/2405.07131) removing sub-agent execution barely mattered, while removing retrieval/theme inputs did. | D | extra agent + handoff | **Unproven. Test it.** The value is likely in the spec, not the role |
| **Design-system-first** (tokens, specs) | Structured UI specs were favoured over prompt-only by 16 designers ([SpecifyUI](https://arxiv.org/html/2509.07334v1)); a shared theme controller improved cross-component consistency ([PrototypeFlow](https://arxiv.org/html/2412.20071v3)). Naming dimensions (type, color, motion) and banned defaults steers Claude ([cookbook](https://platform.claude.com/cookbook/coding-prompting-for-frontend-aesthetics)). | B/C | low (one-time) | **Yes**: cheapest consistency lever |
| **Reference-driven** (benchmark screenshots) | Screenshot-derived design profiles aid style alignment ([SpecifyUI](https://arxiv.org/html/2509.07334v1)); no clean ablation of quality lift found. Models miss elements and layout when reproducing screenshots ([Design2Code](https://arxiv.org/abs/2403.03163)). | B/D | low–medium (image tokens) | **Plausible. A bake-off arm.** Extract principles; do not copy a product's look |
| **Multi-variant then select** | Humans: parallel prototyping beat serial on expert ratings and ad click-through ([Dow 2010](https://hci.stanford.edu/publications/2010/parallel-prototyping/ParallelPrototyping2010-final.pdf)). No direct LLM UI best-of-N study found. | B (human) | N× generation + judging | **Plausible. Use for new screens only**; selection is only as good as the judge (§2) |
| **Component library constraint** (shadcn) | No controlled study found. Reasoning: fewer invented primitives, built-in keyboard/ARIA behaviour. Risk: template look, which Anthropic's originality criterion penalizes ([harness](https://www.anthropic.com/engineering/harness-design-long-running-apps)). | D | low | **Yes by default** for a product app |
| **Accessibility-first** | Prompting helps modestly ([2503.15885](https://arxiv.org/abs/2503.15885)); feeding violations back helps more (inaccessibility rate 0.38 → 0.21 on a 7B model; fine-tuning 0.15, [A11YN](https://arxiv.org/html/2510.13914v1)). LLMs are weak on ARIA. | A | low | **Yes, as an axe gate with feedback**, not as a prompt line |
| **Figma-first vs code-first** | No head-to-head found. In Figma-MCP agent tasks, tool calls caused 71% of errors, about half of those Figma MCP operations ([LH-Bench](https://arxiv.org/html/2603.22744v2)). | D | high | **Code-first.** Use Figma only if the owner designs there |
| Clarifying questions before building | UI/UX experts strongly preferred agents that ask ([Sketch2Code](https://arxiv.org/abs/2410.16232)). | B | human time | For autonomous runs, write assumptions into the spec |

**Caution on aesthetic prompting.** The cookbook and Anthropic's criteria target expressive pages (banning Inter, layered backgrounds, originality weighted high). For a time-tracking calendar, weight task success, density and consistency above originality. Wording such as "museum quality" visibly homogenized outputs ([harness](https://www.anthropic.com/engineering/harness-design-long-running-apps)).

**Recommended default loop (hypothesis to test):** tokens + one-page screen spec → build with shadcn → deterministic checks (§3) → one visual critique by a fresh agent with the rubric (§5) → fix → re-check → second round only if a gate or a criterion ≤2 remains.

## 2. LLM as judge for UI

### 2.1 How much to trust it
- Multimodal LLMs vs 500 human raters: overall pairwise accuracy ~53–60%. Near chance when human preference was close, ~90%+ (GPT-4o, Claude 3.5) when the gap was large. Aesthetic pleasure ~64–69%, ease of use and comfort ~47–52%. Authors: approximators, not replacements ([MLLM as a UI Judge](https://arxiv.org/html/2510.08783), older models).
- Image-only judges agree poorly with humans on web interfaces ([PerceptUI](https://arxiv.org/html/2606.05697)).
- **Consequence:** judges can reject clearly worse UIs. They cannot separate close ones, and they cannot measure ease of use from a still image. Use measured tasks (§3) for that, and the owner for close calls.

### 2.2 Biases and countermeasures

| Bias | Evidence | Countermeasure |
|---|---|---|
| Position | Systematic, varies by judge and task; stronger when quality is close ([Shi et al.](https://arxiv.org/abs/2406.07791)) | Judge every pair in both orders; flip = tie |
| Verbosity / informativeness | [2604.17768](https://arxiv.org/abs/2604.17768): VLM judges favour more informative answers over what the image shows | No builder rationale, code or PR text to judges |
| Self-preference | [Wataoka](https://arxiv.org/abs/2410.21819) | All arms use the same generator model, so it mostly cancels *between arms*; still use ≥2 judge models |
| Leniency | [harness](https://www.anthropic.com/engineering/harness-design-long-running-apps) | Calibrate with anchored examples; require a named defect per variant |
| Visual appeal over task fit | Reported for Design Arena ([commentary](https://duply.ai/blog/design-arena-ai), secondary) | Separate criteria; task metrics measured, not judged |
| Dark/gradient preference | **No study found that measures it.** Treat as a hypothesis | Run the style probe in (a); judge light and dark separately |
| Correlated errors | 9 judges ≈ 2.2 independent votes; 5 capture most of it; best single judge often ≥ panel ([Nine Judges](https://arxiv.org/html/2605.29800v1)) | 3–5 judge configurations; do not read unanimity as proof |

A panel of diverse small judges beat a single large one at lower cost in text tasks ([PoLL](https://arxiv.org/abs/2404.18796)); the correlation result above limits how far that goes.

### 2.3 Pairwise or absolute
- **Pairwise, per criterion, for ranking.** It is what Design Arena, WebDev Arena and UI-Bench use.
- **Absolute 1–5 for gating and regression** (is this screen good enough to ship). MLLM absolute scores tracked human means reasonably (MAE ~0.5, within ±1 72–77%, [UI Judge](https://arxiv.org/html/2510.08783)).

### 2.4 Aggregation and agreement
- **Bradley–Terry** on pairwise outcomes (tie = 0.5 to each), bootstrap intervals **resampling runs**, not judgments. Borda is a fine cross-check when every judge ranks every item. If BT and Borda disagree on the winner, call it a tie.
- **Agreement:** Krippendorff's α across judges per criterion. ≥0.8 reliable, 0.667–0.8 tentative (memory, Krippendorff's convention; [Nine Judges](https://arxiv.org/html/2605.29800v1) uses 0.667). Below 0.667, report the criterion but do not let it decide.
- **Human anchor:** the owner labels 10–20 blind pairs *before* seeing judge output; report judge–owner agreement.

### 2.5 Benchmarks

| Benchmark | Measures | Use to us |
|---|---|---|
| [WebDev Arena](https://arena.ai/blog/webdev-arena) / [method](https://arena.ai/leaderboard/methodology) | Human pairwise votes on generated web apps, Bradley–Terry | Protocol model |
| [Design Arena](https://notes.designarena.ai/methodology/) | Blind human votes, BT-approximated Elo | Protocol model |
| [UI-Bench](https://arxiv.org/abs/2508.20410) | 194 experts, 4,000+ forced choices, TrueSkill; question: "which would you deliver to a client?" Mid-tier tools not separable | Best protocol template; shows how many votes close systems need |
| [Design2Code](https://arxiv.org/abs/2403.03163) | Screenshot → code fidelity, automatic metrics + human | Reference reproduction only |
| [Sketch2Code](https://arxiv.org/abs/2410.16232) | Sketch → prototype, multi-turn | Value of asking questions |
| [UICrit](https://github.com/google-research-datasets/uicrit) | Designer critiques and ratings, ~1,000 mobile UIs | Few-shot calibration examples |
| [WebUIBench](https://arxiv.org/abs/2506.07818) | MLLM WebUI-to-code sub-skills | Model choice, not team workflow |
| [WebGen-Bench](https://arxiv.org/abs/2505.03733) (link from memory) | Site generation: functional agent tests + 1–5 appearance by LLM | Two-part score pattern |
| [VISTA](https://arxiv.org/abs/2605.26144), [WebUIProof](https://arxiv.org/abs/2610.02617), [UI-Redline-bench](https://arxiv.org/abs/2612.03171), [FlowEval](https://arxiv.org/html/2605.04165) | 2026: spec-to-app, execution-verified, edit instructions, reference-based UI eval | Watch; FlowEval reports only moderate judge–human agreement |

## 3. Objective metrics with Playwright

Setup for every variant: `next build && next start`, same seed data, frozen clock (`page.clock.setFixedTime`), viewports 1440×900, 768×1024, 390×844, light and dark, `reducedMotion` both ways for motion checks. Require states: populated, empty, loading, error, dense day with overlaps.

**Accessibility, contrast, targets** ([Playwright docs](https://playwright.dev/docs/accessibility-testing)). Automation finds only part of the problems (Deque reports 57% of issues by volume, [study](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/)).
```ts
const r = await new AxeBuilder({ page })
  .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']) // confirm wcag22aa / target-size in your axe version
  .analyze();
```
- Text contrast 4.5:1, large text 3:1; UI parts and state indicators 3:1 ([WCAG 2.2](https://www.w3.org/TR/WCAG22/)). axe covers text; check borders, focus rings and event-block edges yourself.
- Target size: ≥24×24 CSS px, or a 24px circle on its centre that hits no other target or circle; exceptions for equivalent, inline, user-agent, essential ([SC 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)). Note: a proportional 15-minute block can be under 24px tall. Set a minimum hit height or provide an equivalent control.
```ts
const boxes = await page.$$eval('a[href],button,input,select,textarea,[role=button],[tabindex]:not([tabindex="-1"])',
  els => els.map(e => e.getBoundingClientRect()).filter(r => r.width && r.height).map(r => r.toJSON()));
// fail = (w<24||h<24) && its 24px circle intersects another box or undersized circle
```

**Layout utilization, density, alignment, tokens** (our definitions; thresholds are not standards. [AIM](https://github.com/aalto-ui/aim) and [UIM](https://github.com/M-Colley/user-interface-metrics) offer validated-literature screenshot metrics if wanted).
```ts
const m = await page.evaluate(() => {
  const vis = [...document.querySelectorAll('body *')].filter(e => e.checkVisibility());
  const content = vis.filter(e => e.matches('img,svg,canvas,input,button,select,textarea,[data-event]')
    || [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
  const C = 8, cols = Math.ceil(innerWidth/C), rows = Math.ceil(innerHeight/C), cells = new Set();
  const lefts = [], sizes = new Set(), colors = new Set();
  for (const e of content) {
    const r = e.getBoundingClientRect(); lefts.push(Math.round(r.left));
    for (let y = Math.max(0,r.top/C|0); y < Math.min(rows, Math.ceil(r.bottom/C)); y++)
      for (let x = Math.max(0,r.left/C|0); x < Math.min(cols, Math.ceil(r.right/C)); x++) cells.add(y*cols+x);
  }
  for (const e of vis) { const s = getComputedStyle(e);
    sizes.add(s.fontSize); colors.add(s.color);
    if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') colors.add(s.backgroundColor); }
  const q = [0,0,0,0]; cells.forEach(i => q[((i/cols|0) >= rows/2)*2 + ((i%cols) >= cols/2)]++);
  return { util: cells.size/(cols*rows), balance: 1 - (Math.max(...q)-Math.min(...q))/(cells.size/4 || 1),
           lefts, sizes: sizes.size, colors: colors.size };
});
```
- Alignment score = share of left edges that fall in a cluster of ≥3 edges (±1px). Grid adherence = share of paddings, margins and gaps that are multiples of 4px (Tailwind's scale).
- Token adherence = also grep the diff for arbitrary values (`\[#`, `-\[\d+px\]`) and raw hex/rgb.
- A calendar is legitimately dense: compare utilization and density **between variants**, do not gate on them.

**Proportional-block fidelity** (brief-specific, the most important check): for each `[data-event]`, `error = |height − durationMin × pxPerMin|` and `|top − (startMin − gridStartMin) × pxPerMin|`; pass if ≤2px (documented minimum height excepted). Also: no two overlapping events cover each other's title. Require `data-start`/`data-end` in the brief.

**CLS, LCP, INP.** Good: LCP ≤2.5s, INP ≤200ms, CLS ≤0.1, at the 75th percentile of real loads ([web.dev](https://web.dev/articles/vitals)). Playwright gives lab proxies only: run ≥5 times with CPU throttling (CDP `Emulation.setCPUThrottlingRate`, rate 4) and take the median.
```ts
await page.addInitScript(() => { window.__v = { cls:0, lcp:0, inp:0 };
  new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) __v.cls += e.value; }))
    .observe({ type:'layout-shift', buffered:true });
  new PerformanceObserver(l => l.getEntries().forEach(e => __v.lcp = e.startTime))
    .observe({ type:'largest-contentful-paint', buffered:true });
  new PerformanceObserver(l => l.getEntries().forEach(e => { if (e.interactionId) __v.inp = Math.max(__v.inp, e.duration); }))
    .observe({ type:'event', durationThreshold:16, buffered:true }); });
```
(The CLS sum is simpler than the official session-window definition; the `web-vitals` library is exact.)

**Clicks and keyboard path (KLM/GOMS).** Script the same tasks on each variant: T1 pick a 2-week range; T2 jump back to this week; T3 open the longest event on Thursday; T4 T1 by keyboard only. Count clicks and keys, then `time = ΣK + ΣP + ΣB + ΣH + ΣM + ΣR` with K≈0.2s, P=1.1s, B=0.1s per press or release, H=0.4s, M=1.35s ([KLM](https://en.wikipedia.org/wiki/Keystroke-level_model)). Apply the M rules identically to all variants. Keyboard: count Tab/arrow presses to reach each target; fail on traps, invisible or fully obscured focus ([2.4.11](https://www.w3.org/TR/WCAG22/)). Count the shortest path a scripter finds, reviewed by a second agent, or the number measures the script.

**Motion.** `document.getAnimations()` after each interaction, plus computed `transitionDuration`. Norm: most UI motion 100–500ms; ~100ms for toggles, 200–300ms for modals; 500ms drags ([NN/g](https://www.nngroup.com/articles/animation-duration/)). Under `prefers-reduced-motion`, non-essential motion must stop ([2.3.3, AAA](https://www.w3.org/TR/WCAG22/)). Loops such as spinners are exempt from the duration cap.

**Bundle delta.** Sum compressed JS bytes the route actually loads and subtract the baseline commit. This avoids relying on `next build` output, which differs across Next versions.
```ts
const cdp = await page.context().newCDPSession(page); await cdp.send('Network.enable');
const js = new Set(); let bytes = 0;
cdp.on('Network.responseReceived', e => e.type === 'Script' && js.add(e.requestId));
cdp.on('Network.loadingFinished', e => js.has(e.requestId) && (bytes += e.encodedDataLength));
await page.goto(url, { waitUntil: 'networkidle' });
```

## 4. Adoption KPIs
Measured per approach, over k runs, against the baseline: quality lift, variance, tokens, wall time, human interventions, dependency risk, portability, maintenance. Formulas in (b), scoring in (c). Read transcripts of failed and top runs before trusting any number ([Anthropic](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)).

## 5. Design rubric for every UI change
Score 1–5; 2 and 4 are between the anchors. Cite a screenshot region or element for every score ≤3. Sources (memory): [Nielsen's 10 heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/), [Gestalt/Fitts/Hick summaries](https://lawsofux.com/), [response-time limits](https://www.nngroup.com/articles/response-times-3-important-limits/).

| # | Criterion | 1 | 3 | 5 |
|---|---|---|---|---|
| 1 | **Task success** (match to real world, user control) | Main task unclear or blocked | Works with hesitation or detours | Obvious first time; undo/cancel; user's vocabulary |
| 2 | **Hierarchy** | Everything competes | Primary action findable | Eye goes primary → secondary → detail |
| 3 | **Grouping** (proximity, similarity, alignment) | Related items scattered, ragged edges | Mostly grouped, some drift | Structure readable with borders removed |
| 4 | **Consistency** (tokens, patterns, platform) | One-off styles and behaviours | Minor deviations | Only tokens; same thing looks and acts the same |
| 5 | **Targets and choices** (Fitts, Hick) | Tiny or distant frequent actions; choice overload | Adequate | Frequent actions large and near; presets and progressive disclosure |
| 6 | **Feedback and status** | Actions silent | Feedback, late or weak | Immediate (~100ms), visible state, wait >1s indicated |
| 7 | **States** (empty, loading, error, dense, long text) | Only happy path | Present but generic | Each explains and offers the next step; no layout jump |
| 8 | **Error prevention and recovery** | Invalid input accepted or dead end | Error shown | Invalid states impossible; plain-language fix |
| 9 | **Recognition and efficiency** | Must remember; mouse only | Labels visible; keyboard works | Selection and context visible; shortcuts for repeat use |
| 10 | **Minimalism and density** | Clutter or wasted space | Acceptable | Every element earns its place; data gets the space |
| 11 | **Motion purpose** | Decorative or slow | Harmless | Explains a change, in range, respects reduced motion |
| 12 | **Responsive and accessible** | Breaks at a viewport or by keyboard | Usable with defects | Clean at 390/768/1440, keyboard complete, axe clean |

---

## (a) Judging protocol

**Freeze first** (commit before any run): brief, seed data, tasks T1–T4, metrics, gates, weights, owner tie-break rule.

1. **Run**: 4 arms (one is baseline) × k≥3 runs, isolated worktrees, same model, same token and time budget. Log tokens, wall time, interventions, new dependencies.
2. **Gate** (b, hard gates). Failures are not judged; they count against the arm's consistency.
3. **Capture** per artifact: 3 viewports × states (populated, empty, error, picker open, dense day) + 390px populated + a task filmstrip. Light and dark as separate sets. Same order, same size.
4. **Blind**: random IDs, strip branch, agent and approach names, disable dev overlays, no code or rationale. A script holds the mapping; neither judges nor orchestrator reads it until scoring ends.
5. **Calibrate** judges with 3 scored anchor screens (good, middling, bad; UICrit-style critiques). Then run controls:
   - identical pair A/A → must answer tie;
   - planted defect (misaligned grid, low contrast, broken proportions) → intact version wins ≥90%;
   - style probe: same UI plain vs dark-gradient restyle → no systematic preference (>70% one way = bias; report it and discount the visual criterion).
6. **Judges**: 3–5 configurations varying model (e.g. two Claude models) and lens (end user doing the task, design lead, accessibility reviewer). Lens diversity is untested ([Nine Judges](https://arxiv.org/html/2605.29800v1)). A non-Claude judge would help, but sends screenshots to an outside service: owner approval needed.
7. **Judge** each cross-arm pair in **both orders**, one pair per fresh context. Per criterion (visual hierarchy, grouping/consistency, density, state coverage, calendar readability), then overall: "Which would you ship to a paying user?" Answer A / B / tie, with the evidence written before the verdict. Criteria 1, 5, 6, 12 rely on measured results, not opinion.
   - Volume: k=1 → 6 pairs × 2 × 3 judges = 36 calls. k=3 → 54 cross-arm pairs × 2 × 3 = 324 calls.
8. **Aggregate**: order flip → tie. Bradley–Terry per criterion and overall; 95% bootstrap over runs; Borda as cross-check; α per criterion; report n_eff/J if computable.
9. **Decide the UI**: owner sees the top 2 (blind, live apps, not only screenshots) with the metrics. Owner's pick is final. Record it; if it contradicts the judges, keep the pair as a calibration anchor.
10. **Decide the tooling**: scorecard (c). Never from the single winning UI.

Limit: with k=3, only large differences will be distinguishable. "No clear difference" is a valid result, and then the cheaper approach wins.

## (b) KPI table

Thresholds marked **std** are published standards; the rest are **ours**, set them before the run.

| KPI | Formula | Threshold | Gate? |
|---|---|---|---|
| axe violations | count of serious + critical, all states | 0 (ours; WCAG AA std) | hard |
| Contrast | min ratio | ≥4.5 text, ≥3 large/UI (std) | hard |
| Target size | failing targets after spacing exception | 0 (std) | hard |
| Keyboard completion | tasks done keyboard-only / tasks | 100% | hard |
| Functional tasks | tasks passed / tasks | 100% | hard |
| Block fidelity | blocks within 2px / blocks | 100% | hard |
| CLS / LCP / INP (lab) | median of ≥5 throttled runs | ≤0.1 / ≤2.5s / ≤200ms (std, field p75) | hard |
| Supply chain | new deps with high/critical advisory or incompatible license | 0 | hard |
| Bundle delta | route JS compressed bytes − baseline | ≤50 KB; >100 KB fails (ours) | soft / hard >100 |
| New dependencies | count, with [OpenSSF Scorecard](https://github.com/ossf/scorecard) (0–10) | justify each; review if <5 | soft |
| Alignment | edges in clusters ≥3 / edges | ≥0.85 | soft |
| Spacing grid | 4px multiples / spacing values | ≥0.95 | soft |
| Type sizes / colors | distinct computed values | ≤6 sizes; ≤ token palette, 0 raw values | soft |
| Utilization, balance | covered cells / cells; quadrant formula §3 | relative only | info |
| Motion | UI transitions in 100–500ms / all | 100% | soft |
| Task effort | Σ KLM seconds, T1–T3; keys for T4 | ≤ baseline | soft |
| Rubric score | mean of §5, 1–5 | ≥3.5, none ≤2 (ours) | soft |
| **Quality lift** | BT win probability vs baseline; also rubric Δ | lift if win prob ≥0.65 and CI lower bound >0.5 | adoption |
| **Consistency** | SD of rubric score across runs; gate pass rate = passing runs / k | SD ≤0.4; pass rate ≥ baseline | adoption |
| **Token cost** | median total tokens / baseline median (all agents and judges used by the approach) | ≤2× good, >4× poor | adoption |
| **Wall time** | median / baseline median | ≤1.5× good, >3× poor | adoption |
| **Human interventions** | count per run (unblock, fix, clarify) | ≤ baseline | adoption |
| Judge agreement | Krippendorff α | ≥0.667 to count | validity |
| Portability | 0–5: works unchanged on a second project | ≥3 | adoption |
| Maintenance | files, prompts and services to keep current; est. hours/month | 0–5 score | adoption |

## (c) Adoption scorecard

**Hard gates (any failure = not adopted):** the hard gates in (b) pass in ≥80% of runs and at least as often as baseline; no critical supply-chain finding; no secret or user data sent to an unapproved service; license compatible; the team can run it unattended.

**Weighted score** (each 0–5; total = Σ weight × score / 5, out of 100):

| Dimension | Weight | 0 | 3 | 5 | Why this weight |
|---|---|---|---|---|---|
| Quality lift | 35 | none or worse | win prob ~0.65 | ≥0.8, CI clear, owner agrees | The reason to adopt at all |
| Consistency | 15 | more variance than baseline | SD ≤0.4 | SD ≤0.25, all runs pass gates | Unattended team: a lucky best case is worth little |
| Token + wall cost | 20 | >4× tokens | ~2× | ≤1.2× | Paid on every UI ticket; refinement cost grows faster than quality ([2604.05839](https://arxiv.org/html/2604.05839)) |
| Human interventions | 10 | many | = baseline | zero | Autonomy is the goal |
| Dependency / supply chain | 8 | risky new deps | few, healthy | none | Severe cases already gated |
| Portability | 7 | this screen only | minor edits | any project | It ships in a reusable plugin |
| Maintenance | 5 | own service/integration | some prompt upkeep | static file | Smallest, partly covered by portability |

The weights are a judgment call, not from research. They put quality and token cost first, matching the team's stated priority. **Check sensitivity:** move each weight ±5; if the adopt/reject answer changes, call it marginal.

**Decision:** adopt if gates pass AND quality-lift CI excludes "no better" AND score ≥70. 55–69 or k<3: trial, re-test on the next screen. <55: reject. A cheaper approach with equal quality may be adopted on cost if quality is not worse (lower bound of win prob ≥0.4). Re-run the bake-off after a model upgrade: harness parts can stop paying off ([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)).

## Open gaps
No controlled evidence found for: designer/builder split, shadcn constraint, Figma-first vs code-first, LLM best-of-N for UI, or a dark-gradient judge bias. The bake-off can test the first and fourth if arms are designed to differ in one thing each.
