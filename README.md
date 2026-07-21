# Wake on Time

**An Interactive PK/PD Simulator for Patient-Specific Propofol Response**

Wake on Time is an educational, propofol-*inspired* pharmacokinetic / pharmacodynamic
(PK/PD) simulation. It lets a visitor feel — rather than calculate — why anaesthesia is hard:
the drug concentration in the blood is not the same as the concentration at the effect site,
the brain effect arrives with a delay, individual patients respond differently, a population
prediction is uncertain, and observing the individual patient can sharpen that prediction.

> **Educational simulation — not for clinical use.** All quantities are abstract and
> dimensionless. Infusion is expressed as an intensity from 0–100 % and concentrations use
> arbitrary units. Nothing here is a clinical dosing recommendation.

---

## Run it

It is a fully static site. Just open the file:

```
open index.html
```

No build step, no dependencies, no server, no network access required.

## Files

| File          | Purpose                                                        |
| ------------- | -------------------------------------------------------------- |
| `index.html`  | Semantic markup for all six screens + inline SVG illustrations |
| `styles.css`  | Cinematic operating-room theme, fully responsive               |
| `app.js`      | 3-compartment PK model, effect-site delay, MAP personalization, charts |
| `.nojekyll`   | Tells GitHub Pages to serve the files as-is                    |
| `README.md`   | This file                                                      |

## The model (in short)

A simplified three-compartment PK model with an effect-site link:

```
dA1/dt = input − (k10 + k12 + k13)·A1 + k21·A2 + k31·A3
dA2/dt = k12·A1 − k21·A2
dA3/dt = k13·A1 − k31·A3
Cp     = A1 / V1
dCe/dt = ke0·(Cp − Ce)

effect        = Ce^γ / (EC50^γ + Ce^γ)
HypnosisIndex = 100·(1 − effect)
```

Personalization uses a lightweight MAP-style grid search over EC50: after ≥3 observed
responses it scores candidate EC50 values by prediction error plus a soft penalty for
straying from the population value, then narrows the displayed uncertainty band. This is a
teaching device, **not** a clinically validated Bayesian dosing system.

## Deploy to GitHub Pages

1. Create a repository (e.g. `wake-on-time`) and push these files to the default branch.
2. In **Settings → Pages**, set **Source** to *Deploy from a branch*, pick your branch and
   the `/ (root)` folder, then **Save**.
3. Your site will be published at `https://<username>.github.io/wake-on-time/`.

The site uses only relative asset paths and no client-side routing, so it works correctly
from a project sub-path such as `/wake-on-time/`. The included `.nojekyll` file prevents
GitHub's Jekyll processor from interfering with the assets.

## Accessibility & performance

- Keyboard operable with visible focus states; controls have accessible labels.
- State is not communicated by colour alone (text labels accompany every state).
- Respects `prefers-reduced-motion`.
- No external images or videos; illustrations are inline SVG / CSS.
- The simulation loop uses `requestAnimationFrame` and pauses when the tab is hidden.

## Licence

Provided as an educational portfolio piece for AIRI Summer School. Use freely for teaching.
