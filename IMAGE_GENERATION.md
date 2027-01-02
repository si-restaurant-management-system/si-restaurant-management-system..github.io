# Stock Food Image Generation: Handoff

Generate South Indian food photos on a GPU VM (GCP or Azure) for a restaurant booking web app, and register them in `assets/stock/manifest.json`.

No new images have been generated yet, and nothing below has been run on a VM.

## 1. Current state

- The app is a static site. The owner's menu screen loads `./assets/stock/manifest.json` to list starter photos (`js/admin-menu.js`).
- Three images exist and must be kept as they are: `masala-dosa.webp`, `idli-vada.webp`, `filter-coffee.webp`.
- The PRD target is about 40 images in total. This file lists 37 new ones.

Current `manifest.json`:

```json
[
  { "file": "masala-dosa.webp", "name": "Masala Dosa" },
  { "file": "idli-vada.webp", "name": "Idli Vada" },
  { "file": "filter-coffee.webp", "name": "Filter Coffee" }
]
```

## 2. Output requirements

- 500×500 WebP, about 25–35 KB each.
- Lowercase, hyphenated file names, saved in `assets/stock/`.
- One manifest entry per image: `{ "file": "<slug>.webp", "name": "<Dish Name>" }`.
- Same look as the existing three: realistic, brass or steel serveware, banana leaf, dark rustic wood, warm light.

## 3. Model

[FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B)

- Apache 2.0, so commercial use is allowed. The download is not gated.
- Needs about 13 GB of GPU memory. The download is about 15 GB.
- Use Diffusers `Flux2KleinPipeline`, `torch.bfloat16`, 4 steps, guidance 1.0.
- Generate at 1024×1024, then downscale to 500×500.

## 4. VM options

US list prices found on 2 January 2027. Check your own region.

| Cloud | VM | GPU | Approx. price per hour | Note |
|---|---|---|---|---|
| GCP | `g2-standard-8` | L4, 24 GB | $0.85 | **Recommended** |
| Azure | `Standard_NC4as_T4_v3` | T4, 16 GB | $0.53 | Cheaper, but tight on memory and no benchmark found. Use `enable_model_cpu_offload()` and check `bfloat16` behaviour |
| Azure | `Standard_NV36ads_A10_v5` | A10, 24 GB | $3.20 | Works, but costly for this job |

- GCP free trial accounts cannot attach GPUs. Upgrade to a paid account first.
- On either cloud, request GPU quota before creating the VM. Approval time varies.
- Use a GPU-ready image (for example a GCP Deep Learning VM) and about 100 GB of disk.
- **Stop or delete the VM afterwards.** Disks can keep billing after a VM is stopped.

## 5. Time estimate

A [published benchmark](https://github.com/mxmarchal/vultus/blob/main/docs/benchmarks/2026-07-16-flux2-klein-gpus.md) (1024×1024, 4 steps) measured about 4.9 s per image on an L4 and 3.9 s on an A10, once the model is loaded.

| Work | L4 |
|---|---|
| 37 images, one attempt each | about 3 min |
| 37 dishes × 4 variants = 148 images | about 12 min |
| First-time setup and model download (rough guess) | 30–60 min |
| Picking the best and redoing bad ones (rough guess) | 30–60 min |

Allow 1–2.5 hours in total after quota is approved, or roughly $1–3 of L4 VM time.

## 6. Prompts

Prompt = base style + the dish's scene.

**Base style:**

> Realistic food photograph, dark rustic wooden table, warm soft light, 45-degree angle, single serving centred, square composition, no text, no people, no hands.

| File | Name | Scene |
|---|---|---|
| plain-dosa.webp | Plain Dosa | crisp golden folded dosa on a banana leaf on a brass plate, steel bowls of sambar and coconut chutney |
| ghee-roast.webp | Ghee Roast | tall cone-shaped thin crisp dosa glistening with ghee, brass plate, sambar and chutney |
| onion-dosa.webp | Onion Dosa | golden dosa topped with browned chopped onion and green chilli, banana leaf, sambar and chutney |
| rava-dosa.webp | Rava Dosa | thin lacy net-textured semolina dosa with cumin and onion, banana leaf, sambar and chutney |
| set-dosa.webp | Set Dosa | three small thick spongy dosas overlapping, banana leaf, bowls of vegetable saagu and chutney |
| mysore-masala-dosa.webp | Mysore Masala Dosa | dosa opened to show red chutney spread and potato masala, banana leaf, sambar and coconut chutney |
| paper-dosa.webp | Paper Dosa | very long paper-thin crisp rolled dosa extending past the plate, sambar and chutney |
| neer-dosa.webp | Neer Dosa | soft thin white lacy rice crepes folded into triangles, banana leaf, coconut chutney |
| onion-uttapam.webp | Onion Uttapam | thick soft round pancake topped with onion, tomato and coriander, banana leaf, sambar and chutney |
| appam.webp | Appam | bowl-shaped appams with lacy crisp edges and soft white centre, bowl of vegetable stew in coconut milk |
| idiyappam.webp | Idiyappam | nests of fine steamed white rice noodles, banana leaf, bowl of coconut milk |
| idli.webp | Idli | three round white steamed idlis, banana leaf, steel bowls of sambar and coconut chutney |
| medu-vada.webp | Medu Vada | two golden ring-shaped lentil vadas with a hole in the centre, banana leaf, sambar and chutney |
| mysore-bonda.webp | Mysore Bonda | round golden deep-fried flour fritters, banana leaf, coconut chutney |
| paniyaram.webp | Paniyaram | small round golden-brown batter dumplings, brass plate, two chutneys |
| ven-pongal.webp | Ven Pongal | creamy rice and moong dal with whole black pepper, cumin, cashews, curry leaves and ghee, sambar and chutney |
| upma.webp | Upma | soft semolina upma with mustard seeds, curry leaves and cashews, banana leaf, chutney |
| khara-bath.webp | Khara Bath | savoury semolina with vegetables, neatly moulded, banana leaf, coconut chutney |
| kesari-bath.webp | Kesari Bath | orange semolina sweet with cashews and raisins, neatly moulded, banana leaf |
| poori-masala.webp | Poori Masala | puffed golden pooris with a bowl of yellow potato masala, steel plate |
| chapati-kurma.webp | Chapati Kurma | soft chapatis with brown spots, bowl of creamy vegetable kurma, steel plate |
| parotta.webp | Parotta | flaky layered coiled flatbreads, bowl of vegetable salna, banana leaf |
| veg-meals.webp | Veg Meals | full South Indian meal on a banana leaf: white rice, sambar, rasam, poriyal, kootu, curd, pickle and papad |
| chicken-meals.webp | Chicken Meals | South Indian meal on a banana leaf: white rice, chicken curry, rasam, side dishes and papad |
| sambar-rice.webp | Sambar Rice | rice mixed with vegetable sambar, ghee and curry leaves, brass bowl, papad |
| bisi-bele-bath.webp | Bisi Bele Bath | soft orange-brown rice, lentil and vegetable dish topped with boondi, brass bowl |
| curd-rice.webp | Curd Rice | white curd rice tempered with mustard seeds and curry leaves, steel bowl, pickle |
| lemon-rice.webp | Lemon Rice | yellow rice with peanuts and curry leaves, lemon wedge, banana leaf |
| tamarind-rice.webp | Tamarind Rice | brown tamarind rice with peanuts and dried red chillies, banana leaf |
| veg-biryani.webp | Veg Biryani | long-grain biryani with mixed vegetables and mint, brass pot, bowl of raita |
| chicken-biryani.webp | Chicken Biryani | long-grain biryani with chicken pieces and fried onion, brass pot, bowl of raita |
| masala-chai.webp | Masala Chai | milky spiced tea in a small clear glass, cardamom pods and cinnamon beside it |
| badam-milk.webp | Badam Milk | pale yellow almond milk in a glass tumbler with saffron and almond slivers |
| buttermilk.webp | Buttermilk | thin spiced buttermilk in a steel tumbler with curry leaves and ginger |
| lime-juice.webp | Lime Juice | fresh lime juice in a clear glass with lime slices and mint |
| gulab-jamun.webp | Gulab Jamun | deep brown milk dumplings in sugar syrup, small brass bowl |
| payasam.webp | Payasam | creamy vermicelli payasam with cashews and raisins, small brass bowl |

## 7. Tasks for AI Studio

1. Give exact commands to create the VM (GCP L4 preferred) and install the GPU driver, PyTorch, `diffusers`, `transformers`, `accelerate` and `Pillow`.
2. Write `generate.py` that:
   - loads the model once;
   - reads the dishes from section 6;
   - makes 4 variants per dish with fixed seeds, saved as `candidates/<slug>-<seed>.png`;
   - skips files that already exist, so it can be re-run.
3. Write `publish.py` that:
   - takes a list of the chosen `<slug>-<seed>` picks;
   - resizes each to 500×500 WebP, adjusting quality to stay at or below 35 KB;
   - appends entries to `manifest.json` without duplicates, keeping the existing three and one entry per line.
4. Give commands to copy the results back to the local machine and delete the VM.

## 8. Checklist before publishing

- [ ] Each dish looks right (medu vada has a hole, chutneys and sides match).
- [ ] No text, watermarks, hands or distorted utensils.
- [ ] Vegetarian dishes show no egg or meat.
- [ ] Every manifest entry has a matching file, and `manifest.json` is valid JSON.
- [ ] Every file is 500×500 and at most 35 KB.
