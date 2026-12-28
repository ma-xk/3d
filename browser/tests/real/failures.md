## What still fails

With every hole closed, three scans aren't ready, and the page says so instead of calling them done. All three are open sheets or
whole scenes and not objects, so a third to a half of the surface has to be made up, and the new part cuts through the old.

- **Statue Ornament Wall:** a carved wall scanned only from the front, in two pieces that already cut through themselves in over 3,000 places.
- **Small Panel:** another front-only relief. Its surface also twists over itself, so part of it has to be taken out first.
- **Old jet engines:** a phone scan of a room, in more than 1,300 pieces with over 2,800 holes. It isn't one object.

The page offers to rebuild these: it gives an open sheet a slab behind it and wraps everything in a new surface, on a grid of about 400 steps
along the longest side. With that, all three pass every check. The two reliefs come out as solid slabs with their carving on the front. The room
is still a room, and nobody should expect a useful print of it. This isn't in the table, because it's off until someone asks for it.

With only small holes closed, as the page starts out, 16 scans aren't ready. That's nearly always a missing underside, which is left open
until someone chooses to close it.

## What to know about these numbers

- **First look:** the kept-aside half scored 16 of 18 before any of it had been used for fixing, and one of those 16 gave an STL that didn't read back
  right. What it showed was then fixed, so its score in the table is no longer a blind one.
- **Not all of these were hard.** Many arrived closed, because scanning programs often close things themselves.
- **"Lost" includes the loose bits** that the page removes on purpose. That's why the worst figure can be large while the 99% figure is zero.
- **Are rounded patches closer to the truth?** `punch.mjs` cuts 217 holes in the smaller scans where the surface is known and closes each one both
  ways. The usual error is about half that of a flat patch at every size, from 4% to 35% of the scan's length. They were closer in 163 of the 186
  that were rounded, and worse in the rest, mostly small holes beside a sharp edge or in something flat.
- **Smoothing** is off here. With it on strong, the same 33 are ready.
- **Outside check:** lib3mf opened every file that was called ready, and manifold3d found each one solid and cut it into 40 layers. Neither looks for
  surfaces that cut through each other, and neither is a slicer. Nothing here has been printed.
- **Scale:** most of these files give no true size. Read as they are, a doll comes out a kilometer tall. The page asks people to check.
