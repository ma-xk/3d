# How Scanmender does on real scans

36 scans made by other people with phones, cameras, laser and structured light scanners, each under an open license. 31 of them have something wrong: 23 aren't closed, and the rest have loose pieces or triangles that cut through others. The others arrived clean, and are here to show that a good scan isn't harmed.

Half were used while fixing the engine. The other half were kept aside until the fixes were done, so their first score is the fairer one.

| Ready to slice | Used while fixing | Kept aside | All |
|---|---|---|---|
| Every hole closed | 16 of 18 | 17 of 18 | 33 of 36 |
| Small holes only, as the page starts out | 12 of 18 | 8 of 18 | 20 of 36 |

"Ready" means the saved file was read back and is closed, untangled, facing out, the right size, and not cut through by new surface. It doesn't mean printed: none of these has been.

- **Export:** 72 of 72 finished repairs gave an STL that reads back the same. Every 3MF is read back and compared before it's offered.
- **Time:** half took under 4.3 seconds. The biggest, 2,774,263 triangles, took 38. Measured on a desktop Mac, five at a time.
- **Memory:** half used under 549 MB, and the most was 2,837 MB. That's Node's whole process; a browser differs.
- **Distance:** 20,000 points spread over the scan, each measured to the nearest point of the result, as a share of the scan's longest side.

## What still fails

With every hole closed, three scans aren't ready, and the page says so instead of calling them done. All three are open sheets or
whole scenes and not objects, so a third to a half of the surface has to be made up, and the new part cuts through the old.

- **Statue Ornament Wall:** a carved wall scanned only from the front, in two pieces that already cut through themselves in over 3,000 places.
- **Small Panel:** another front-only relief. Its surface also twists over itself, so part of it has to be taken out first.
- **Old jet engines:** a phone scan of a room, in more than 1,300 pieces with over 2,800 holes. It isn't one object.

With only small holes closed, as the page starts out, 16 scans aren't ready. That's nearly always a missing underside, which is left open
until someone chooses to close it.

## What to know about these numbers

- **First look:** the kept-aside half scored 16 of 18 before any of it had been used for fixing, and one of those 16 gave an STL that didn't read back
  right. What it showed was then fixed, so its score in the table is no longer a blind one.
- **Not all of these were hard.** Many arrived closed, because scanning programs often close things themselves.
- **"Lost" includes the loose bits** that the page removes on purpose. That's why the worst figure can be large while the 99% figure is zero.
- **Outside check:** lib3mf opened every file that was called ready, and manifold3d found each one solid and cut it into 40 layers. Neither looks for
  surfaces that cut through each other, and neither is a slicer. Nothing here has been printed.
- **Scale:** most of these files give no true size. Read as they are, a doll comes out a kilometer tall. The page asks people to check.

## Used while fixing

| Scan | Triangles | Holes / pieces / cut-throughs before | Small holes only | Every hole closed | Cut-throughs after | Surface made up | Scan moved or lost: 99% / worst | Repair | Memory |
|---|--:|--:|---|---|--:|--:|--:|--:|--:|
| [T-34 Plastic Model (Raw Scan)](https://zenodo.org/records/10325967) | 1,000,000 | 1 / 3 / 3 | not ready | ready | 0 | 13.97% | 0 / 0 | 15.5 s | 1,514 MB |
| [MHNC-UP-020053, Attic black-figure shoulder lekythos, Group of Vatican G 52](https://zenodo.org/records/5101937) | 397,272 | 64 / 1 / 0 | ready | ready | 0 | 1.39% | 0 / 0.02% | 6.2 s | 757 MB |
| [Frans Andreis Statue](https://zenodo.org/records/10332161) | 595,968 | 0 / 1 / 809 | ready | ready | 0 | 0.51% | 0 / 0.12% | 9.4 s | 868 MB |
| [Mythical Beast - Artec 3D Scan](https://zenodo.org/records/10349861) | 250,000 | 0 / 1 / 64 | ready | ready | 0 | 0.09% | 0 / 0.32% | 3.4 s | 514 MB |
| [Old jet engines (iPhone Lidar)](https://zenodo.org/records/10379837) | 779,963 | 2,837 / 1,322 / 13 | not ready | **not ready** | 36,499 | 36.53% | 1.89% / 15.30% | 31.6 s | 1,326 MB |
| [Lublin brick photogrammetry](https://zenodo.org/records/10340781) | 65,014 | 0 / 1 / 8 | ready | ready | 0 | 0.09% | 0 / 0.04% | 1.1 s | 211 MB |
| [Ancestral Pueblo Pottery Sherd](https://zenodo.org/records/10290861) | 9,582 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0 / 0 | 0.2 s | 84 MB |
| [EinScan-S Shell 3D Scan](https://zenodo.org/records/10323716) | 578,832 | 0 / 1 / 90 | ready | ready | 0 | 0.09% | 0 / 0.07% | 7.7 s | 891 MB |
| [Horseshoe](https://zenodo.org/records/10265184) | 20,000 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0 / 0 | 0.3 s | 109 MB |
| [Stone Egg 3D Scan](https://zenodo.org/records/10268204) | 101,539 | 1 / 2 / 0 | not ready | ready | 0 | 38.59% | 0 / 0 | 1.6 s | 311 MB |
| [Curled Rat netsuke, test scan](https://zenodo.org/records/10216162) | 63,998 | 0 / 22 / 4 | ready | ready | 0 | 0.01% | 0 / 1.82% | 1.2 s | 206 MB |
| [MHNC-UP-020052, Corinthian globular aryballos](https://zenodo.org/records/5101908) | 181,201 | 6 / 1 / 0 | not ready | ready | 0 | 1.32% | 0 / 0 | 2.0 s | 410 MB |
| [Canis (Xenocyon) lycaonoides from Dmanisi](https://zenodo.org/records/4704327) | 200,000 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0 / 0 | 2.1 s | 438 MB |
| [Terracotta warrior (Eora3D laser scanner)](https://zenodo.org/records/10244402) | 1,000,056 | 0 / 10 / 30 | ready | ready | 0 | 1.41% | 0.02% / 0.37% | 12.5 s | 1,235 MB |
| [Wooden Mask Masque Man 3D Scan](https://zenodo.org/records/10314559) | 30,000 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0.00% / 0.00% | 0.4 s | 124 MB |
| [Slipware Sherd](https://zenodo.org/records/10341907) | 2,774,263 | 74 / 126 / 1,287 | ready | ready | 3 | 0.31% | 0 / 0.17% | 37.8 s | 2,776 MB |
| [Statue Ornament Wall - RAW Scan](https://zenodo.org/records/10309203) | 99,999 | 28 / 28 / 3,306 | not ready | **not ready** | 12,361 | 44.45% | 0 / 1.17% | 9.0 s | 549 MB |
| [Vintage Toy Car (Raw Scan)](https://zenodo.org/records/10382983) | 999,999 | 1 / 1 / 899 | not ready | ready | 0 | 11.92% | 0.85% / 2.51% | 28.5 s | 1,594 MB |

## Kept aside

| Scan | Triangles | Holes / pieces / cut-throughs before | Small holes only | Every hole closed | Cut-throughs after | Surface made up | Scan moved or lost: 99% / worst | Repair | Memory |
|---|--:|--:|---|---|--:|--:|--:|--:|--:|
| [PT-PC-BAPD-9041833, Athenian black-figure tripod pyxis, Amasis Painter](https://zenodo.org/records/5102772) | 1,069,705 | 41 / 1 / 0 | ready | ready | 0 | 0.15% | 0 / 0 | 15.9 s | 1,335 MB |
| [Raw Scan](https://zenodo.org/records/10220039) | 1,127,362 | 0 / 1 / 803 | ready | ready | 803 | 0 | 0 / 0 | 35.3 s | 1,557 MB |
| [Concrete hatch (raw scan)](https://zenodo.org/records/10328988) | 40,448 | 1 / 1 / 0 | not ready | ready | 0 | 40.85% | 0 / 0 | 1.2 s | 298 MB |
| [Milk Can (Raw Scan)](https://zenodo.org/records/10293317) | 49,988 | 0 / 1 / 363 | ready | ready | 363 | 0 | 0 / 0 | 4.1 s | 330 MB |
| [Photogrammetry of a Doll](https://zenodo.org/records/10367958) | 71,294 | 1 / 1 / 599 | not ready | ready | 0 | 8.27% | 0.13% / 0.80% | 1.8 s | 283 MB |
| [Small Panel PLY](https://zenodo.org/records/3348342) | 33,020 | 16 / 1 / 145 | not ready | **not ready** | 581 | 51.57% | 0.01% / 1.09% | 3.3 s | 377 MB |
| [Photogrammetry test and mesh : Ammonoidea](https://zenodo.org/records/10289386) | 5,319 | 1 / 1 / 0 | not ready | ready | 0 | 46.73% | 0 / 0 | 0.5 s | 157 MB |
| [Data and code to perform the"Target deformation" workflow in R: virtual reconstruction of the Equus stenonis holotype skulll](https://zenodo.org/records/3895217) | 497,678 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0 / 0 | 5.3 s | 748 MB |
| [MDDS-2017-0299, Attic red-figure trefoil oinochoe, Class N, The Cook Class](https://zenodo.org/records/5101827) | 443,804 | 67 / 1 / 0 | not ready | ready | 0 | 2.47% | 0 / 0.57% | 8.7 s | 890 MB |
| [Odd Fellow's grave - raw scan](https://zenodo.org/records/10298579) | 144,519 | 3 / 3 / 11 | not ready | ready | 0 | 32.47% | 0 / 5.64% | 4.3 s | 510 MB |
| [PT-PC-Athens-1814, Attic white ground lekythos, Sappho Painter](https://zenodo.org/records/5102757) | 236,345 | 83 / 1 / 0 | not ready | ready | 0 | 5.54% | 0 / 0.21% | 3.9 s | 619 MB |
| [Astronaut 3D Print - Einscan SP](https://zenodo.org/records/10313946) | 2,499,994 | 0 / 1 / 5 | ready | ready | 0 | 0.00% | 0 / 0.00% | 32.7 s | 2,473 MB |
| [1850's Gold Rush Tent/Shop (Raw Scan)](https://zenodo.org/records/10238001) | 154,493 | 9 / 5 / 0 | not ready | ready | 0 | 49.05% | 0 / 2.29% | 4.5 s | 538 MB |
| [Free RAW Scan (eagle)](https://zenodo.org/records/10366019) | 1,167,282 | 0 / 1 / 30 | ready | ready | 0 | 0.70% | 0 / 0.10% | 18.6 s | 1,506 MB |
| [Wooden Statue Of The Woman 3D Scan](https://zenodo.org/records/10300486) | 40,000 | 3 / 1 / 16 | ready | ready | 0 | 0.10% | 0 / 0.20% | 0.7 s | 174 MB |
| [Free Chair! (Raw Scan)](https://zenodo.org/records/10381471) | 999,999 | 30 / 22 / 24 | not ready | ready | 0 | 0.88% | 0 / 22.39% | 15.7 s | 1,414 MB |
| [Saverjus_Cheltenham_Univ_left_door_statue](https://zenodo.org/records/10318008) | 70,716 | 3 / 2 / 4 | not ready | ready | 0 | 55.46% | 0 / 1.88% | 3.0 s | 422 MB |
| [Büste Knabe](https://zenodo.org/records/10355421) | 550,444 | 0 / 1 / 0 | ready | ready | 0 | 0 | 0 / 0 | 5.2 s | 776 MB |

## Where the scans come from

They aren't in this repository. `node tests/real/fetch.mjs` downloads them and checks each file.

- [T-34 Plastic Model (Raw Scan)](https://zenodo.org/records/10325967) by kryik1023, CC-BY-4.0
- [PT-PC-BAPD-9041833, Athenian black-figure tripod pyxis, Amasis Painter](https://zenodo.org/records/5102772) by Moitinho de Almeida, Vera, CC-BY-SA-4.0
- [MHNC-UP-020053, Attic black-figure shoulder lekythos, Group of Vatican G 52](https://zenodo.org/records/5101937) by Moitinho de Almeida, Vera, CC-BY-SA-4.0
- [Raw Scan](https://zenodo.org/records/10220039) by silasmerlin, CC-BY-4.0
- [Frans Andreis Statue](https://zenodo.org/records/10332161) by ahmetguner, CC-BY-4.0
- [Concrete hatch (raw scan)](https://zenodo.org/records/10328988) by dimanikonov, CC-BY-4.0
- [Mythical Beast - Artec 3D Scan](https://zenodo.org/records/10349861) by cimtech, CC-BY-4.0
- [Milk Can (Raw Scan)](https://zenodo.org/records/10293317) by zmartin618, CC-BY-4.0
- [Old jet engines (iPhone Lidar)](https://zenodo.org/records/10379837) by tosolini, CC-BY-4.0
- [Photogrammetry of a Doll](https://zenodo.org/records/10367958) by leobarbaroGS, CC-BY-4.0
- [Lublin brick photogrammetry](https://zenodo.org/records/10340781) by PilotPirx, CC-BY-4.0
- [Small Panel PLY](https://zenodo.org/records/3348342) by Gurpreet Singh, CC-BY-4.0
- [Ancestral Pueblo Pottery Sherd](https://zenodo.org/records/10290861) by rollins_archaeology, CC-BY-4.0
- [Photogrammetry test and mesh : Ammonoidea](https://zenodo.org/records/10289386) by arnaudp, CC-BY-4.0
- [EinScan-S Shell 3D Scan](https://zenodo.org/records/10323716) by weareprintlab, CC-BY-4.0
- [Data and code to perform the"Target deformation" workflow in R: virtual reconstruction of the Equus stenonis holotype skulll](https://zenodo.org/records/3895217) by Omar Cirilli, Marina Melchionna, Carmela Serio and others, CC-BY-4.0
- [Horseshoe](https://zenodo.org/records/10265184) by arkify, CC-BY-4.0
- [MDDS-2017-0299, Attic red-figure trefoil oinochoe, Class N, The Cook Class](https://zenodo.org/records/5101827) by Moitinho de Almeida, Vera, CC-BY-SA-4.0
- [Stone Egg 3D Scan](https://zenodo.org/records/10268204) by marwansameh, CC-BY-4.0
- [Odd Fellow's grave - raw scan](https://zenodo.org/records/10298579) by SquamousIndustries, CC-BY-4.0
- [Curled Rat netsuke, test scan](https://zenodo.org/records/10216162) by artsmia, CC-ZERO
- [PT-PC-Athens-1814, Attic white ground lekythos, Sappho Painter](https://zenodo.org/records/5102757) by Moitinho de Almeida, Vera, CC-BY-SA-4.0
- [MHNC-UP-020052, Corinthian globular aryballos](https://zenodo.org/records/5101908) by Moitinho de Almeida, Vera, CC-BY-SA-4.0
- [Astronaut 3D Print - Einscan SP](https://zenodo.org/records/10313946) by Clever_Creations, CC-BY-4.0
- [Canis (Xenocyon) lycaonoides from Dmanisi](https://zenodo.org/records/4704327) by Saverio Bartolini Lucenti, Joan Madurell-Malapeira, Bienvenido Martínez-Navarro and others, CC-BY-4.0
- [1850's Gold Rush Tent/Shop (Raw Scan)](https://zenodo.org/records/10238001) by craggle, CC-BY-4.0
- [Terracotta warrior (Eora3D laser scanner)](https://zenodo.org/records/10244402) by tomgoskar, CC-BY-4.0
- [Free RAW Scan (eagle)](https://zenodo.org/records/10366019) by mega.dimon.su3, CC-BY-4.0
- [Wooden Mask Masque Man 3D Scan](https://zenodo.org/records/10314559) by zdenkoroman, CC-BY-4.0
- [Wooden Statue Of The Woman 3D Scan](https://zenodo.org/records/10300486) by zdenkoroman, CC-BY-4.0
- [Slipware Sherd](https://zenodo.org/records/10341907) by fpan, CC-BY-4.0
- [Free Chair! (Raw Scan)](https://zenodo.org/records/10381471) by kryik1023, CC-BY-4.0
- [Statue Ornament Wall - RAW Scan](https://zenodo.org/records/10309203) by majedhd, CC-BY-4.0
- [Saverjus_Cheltenham_Univ_left_door_statue](https://zenodo.org/records/10318008) by saverjus, CC-BY-4.0
- [Vintage Toy Car (Raw Scan)](https://zenodo.org/records/10382983) by kryik1023, CC-BY-4.0
- [Büste Knabe](https://zenodo.org/records/10355421) by gussbronze, CC-BY-4.0
