# Inside the Machine

**An interactive, animated walkthrough of how a Large Language Model reads your prompt.**

🔗 **[Open the live visualisation →](https://arafatomer66.github.io/llm-visualized/)**

One sentence — `ShareDeal is Bangladesh's first` — is followed all the way through the
transformer pipeline, from raw characters to the predicted next token
(`group-buying`), and then around the loop again to produce `platform`.

Built for people who are technical but not ML engineers. The animation does the
teaching; the text just anchors it.

---

## The eleven steps

| # | Step | What you see |
|---|------|--------------|
| 01 | **Input Text** | The raw prompt types itself into a terminal |
| 02 | **Tokenization** | The sentence splits apart into token chips, each with its vocabulary ID |
| 03 | **Input Embeddings** | Tokens morph into barcode-style vectors of numbers |
| 04 | **Positional Encoding** | Position tags drop in; a sine/cosine wave is added behind the vectors |
| 05 | **Multi-Head Attention** | Four colour-coded heads draw living arcs between related tokens |
| 06 | **Feed-Forward** | Each vector fires through a mini neural net and comes out refined |
| 07 | **Repeat × N** | A 3D tower of 96 stacked transformer blocks builds itself |
| 08 | **Masked Attention** | The causal mask fills in row by row; the future is hatched out |
| 09 | **Linear + Softmax** | Logits become a probability bar chart over the vocabulary |
| 10 | **Output Prediction** | The winning token pops out of the distribution |
| 11 | **Autoregressive Loop** | The new token is appended and the whole stack runs again |

It closes with a short reflection — *"Is this just autocomplete?"* — comparing
n-gram autocomplete against attention-based prediction side by side.

---

## Running it locally

There is **no build step and no package manager**. The page is three static files.

```bash
git clone https://github.com/arafatomer66/llm-visualized.git
cd llm-visualized
open index.html          # macOS — double-clicking the file works too
```

Or serve it over HTTP if you prefer:

```bash
python3 -m http.server 8000     # then visit http://localhost:8000
# or
npx serve .
```

Because there are zero external requests, it also works completely offline.

---

## How it's built

| Concern | Choice | Why |
|---|---|---|
| Animation | **Web Animations API** + CSS transitions | Native, GPU-composited, cancellable — no GSAP or other library needed |
| Scroll | **IntersectionObserver** | Each step plays once when it scrolls into view, and can be replayed on demand |
| State | Plain JS closures | Eleven independent stages; no framework earns its weight here |
| Fonts | System stacks (`-apple-system`, `ui-monospace`) | Zero network requests, native rendering on every OS |
| Geometry | Live `getBoundingClientRect()` + `ResizeObserver` | Attention arcs re-measure themselves, so they stay glued to the tokens at any width |

Every stage exposes a small `{ play() }` API and owns a cancellable `Timeline`,
so hitting **Replay** tears down every in-flight animation and starts clean.

```
index.html
assets/
  css/styles.css     — design tokens, layout, all component styling
  js/app.js          — timeline utility, 11 stage builders, scroll controller
```

### Interaction

- **Scroll** to advance — each step animates in as it arrives
- **← / →** jump between steps
- **Click the step rail** (left on desktop, bottom on mobile) to jump anywhere
- **Hover a token** in step 5 to isolate the arcs touching it
- **Hover an attention head** in the legend to isolate that head
- **Replay** on any frame to watch that step again

Fully responsive, and `prefers-reduced-motion` collapses every animation to its
final state rather than removing the content.

---

## A note on accuracy

This is a **teaching visualisation, not a simulator.** The pipeline order and the
mechanisms are faithful to a decoder-only transformer, but the numbers are
illustrative and chosen for legibility:

- Token IDs, embedding values and attention weights are hand-picked/seeded, not from a real model
- 16 embedding dimensions are drawn; a real model has thousands
- The probability distribution is invented to make the shape of a softmax obvious
- Layer norms and residual connections are omitted — they matter enormously to
  training, but they'd add boxes without adding intuition

If you want the real thing, start with the paper below.

---

## Credits

An educational visualisation of the transformer architecture described in
**[Attention Is All You Need](https://arxiv.org/abs/1706.03762)** — Vaswani et al., 2017.

The running example uses [ShareDeal](https://sharedealnow.com), a group-buying
platform in Bangladesh, purely as a sentence with interesting internal structure.

Built by [@arafatomer66](https://github.com/arafatomer66).

## License

MIT — see [LICENSE](LICENSE). Use it, fork it, teach with it.
