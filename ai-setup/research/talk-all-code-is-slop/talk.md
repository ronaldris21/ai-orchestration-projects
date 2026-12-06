# All Code Is Slop (Except Mine)

- Speaker: Lauren Tan ("poteto"), SpaceXSI (SpaceX Super Intelligence), Grok Bot team; React Compiler core team member; author of the pstack plugin. Per her GitHub profile: Software Engineer @xai-org.
- Event: AI Engineer (ai.engineer). Video published on the aiDotEngineer YouTube channel.
- Talk page: https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine
- YouTube: https://www.youtube.com/watch?v=O_zcc6Xl12g (title on YouTube: "All Code Is Slop (Except Mine) — Lauren Tan, SpaceXSI")

## Abstract (ai.engineer page)
Lauren Tan shipped 3,000 pull requests to production in a month. On the Grok Bot team at SpaceXSI, getting comfortable with that pace took six months of work on what agents could copy, what the codebase would allow, and how to tell whether a change worked.

(Full essay, slides text, key takeaways and full timestamped transcript are in transcript.md.)

## YouTube description (verbatim)
11,000 pull requests in one month, with a revert rate around 0.5%. Lauren Tan (poteto) shares how the Grok Bot team at SpaceXSI scales AI coding agents through software architecture, lint rules, automated testing, runtime verification and formal verification with TLA+ and Lean. See how Cursor agents and pstack turn these software engineering foundations into reliable software factories.

Speaker info:
- https://x.com/poteto
- https://github.com/poteto
- https://github.com/cursor/plugins/tree/main/pstack

Timestamps:
0:00 - Turning slop into gold
2:03 - The trust pyramid and codebase quality
5:00 - Dune and enforceable architecture
6:56 - Replacing comments with lint rules
9:40 - Runtime verification and feature maps
10:50 - Formal verification and UI testing
11:51 - Spending tokens on verification
13:32 - 11,000 PRs and a 0.5% revert rate
15:11 - Foundations before software factories

(Description also advertises AI Engineer Europe, Feb 17-19, 2027, ExCeL London: https://ai.engineer/europe/2027)

## Links
- https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine.md - markdown version of the talk (essay, slides, transcript); saved as transcript.md
- https://ai.engineer/speakers/lauren-tan - speaker page: "known as poteto, works on Grok Bot at SpaceX Super Intelligence and is a React Compiler core team member"
- https://github.com/cursor/plugins/tree/main/pstack - pstack plugin (Lauren's skills/agents; named in talk slides: /no-comments, /create-verification-skill, /create-formal-verification-skill; speech: statechart skill) -> resources/pstack.md, resources/pstack-key-skills.md
- https://github.com/cursor/plugins - parent repo, Cursor plugin spec and official plugins (slides: "github.com/cursor/plugins")
- https://github.com/poteto - speaker's GitHub -> resources/poteto-related-repos.md (verification-skill-example, how, noodle, brainmaxxing; not linked in the talk itself)
- https://x.com/poteto - speaker's X account (not fetched)
- https://www.linkedin.com/in/laurenelizabethtan - speaker's LinkedIn per ai.engineer page (not fetched)
- https://github.com/aiDotEngineer, https://www.youtube.com/@aiDotEngineer, https://twitter.com/aidotengineer - conference org accounts
- https://ai.engineer/europe/2027 - AI Engineer Europe 2027 promo

## Named in the talk but without a public link found
- Dune: Grok Bot team's internal Electron client framework (bans useEffect in product code; separate renderer/main directories enforced by lint + dependency graph analyzer).
- Cursor's cloud agents / routines / projects; TLA+; Lean.
