# Condition picture credits

The pictures in this folder are shown in the condition library. Each picture's source, licence and credit are
listed in `manifest.json` and shown in the app when the picture is opened. Pictures were resized to 320 px.

| Source | Licence | Credit |
|---|---|---|
| HAM10000 dermoscopy images (held-out test split) | CC BY-NC 4.0 | Tschandl P, Rosendahl C, Kittler H. *The HAM10000 dataset*, Sci Data 5, 180161 (2018) |
| Fitzpatrick17k clinical photos | CC BY-NC-SA 3.0 | Groh M et al., *Evaluating Deep Neural Networks Trained on Clinical Images in Dermatology with the Fitzpatrick 17k Dataset* (2021); images from DermaAmin and Atlas Dermatologico |
| SCIN (Skin Condition Image Network) | SCIN Data Use License (https://github.com/google-research-datasets/scin/blob/main/LICENSE) | Ward A et al., *Creating an Empirical Dermatology Dataset Through Crowdsourcing With Web Search Advertisements*, JAMA Netw Open (2024); Google and Stanford Medicine. Provided "as is", without warranties. Re-identifying people shown is prohibited. |
| Wikimedia Commons (hair loss) | CC0, Public domain, CC BY 2.0 / 4.0 (per picture) | Authors and source pages listed per picture in `manifest.json` |

Rebuild with `python ml/build_condition_gallery.py`. Pictures showing genitals and pictures where a large part is
blacked out for privacy are left out.
