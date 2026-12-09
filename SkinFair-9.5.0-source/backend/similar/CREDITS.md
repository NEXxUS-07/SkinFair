# Similar-case pictures

Shown as the closest labelled examples to a user's photo (decision support only).

| Source | Licence |
|---|---|
| SCIN (Skin Condition Image Network), Ward et al., JAMA Netw Open 2024; Google and Stanford Medicine | SCIN Data Use License; re-identifying people shown is prohibited |
| HAM10000 dermoscopy (held-out test split), Tschandl et al., Sci Data 2018 | CC BY-NC 4.0 |
| Condition library pictures (see ../gallery/CREDITS.md) | per picture |

Rebuild with `python ml/build_similar_cases.py`. Cases photographed at the genitals, groin, buttocks or front
of the torso, and pictures with large blacked-out parts, are left out.
