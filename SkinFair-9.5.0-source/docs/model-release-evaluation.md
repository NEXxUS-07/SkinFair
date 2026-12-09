# SkinFair model release evaluation

Compare model exports on the same cases before changing the app's inference configuration. Keep dermoscopy and ordinary phone photos in separate reports. The current app checkpoint stays in place until a like-for-like evaluation supports replacement.

## Inputs

- A labeled case manifest with `image_id,group_id,split,label`. Use one pseudonymous group ID per patient where known, or per lesion when patient IDs are unavailable. Splits are `validation` and `test`. Optional `skin_tone` and `device` columns produce separate test breakdowns. Prefer independently collected test images and labels.
- One CSV with a `group_id` column containing the union of groups used to train the models under comparison. Use the same IDs and namespace as the case manifest.
- Separate prediction CSVs for the current model and each candidate. Each has `image_id` and one probability column per class, such as `p_mel` or `p_nv`. Use the same class definitions, examples, and evaluation preprocessing for each comparison. Each image must have one prediction in each export.

## Comparisons

1. **Dermoscopy.** Use the existing ensemble as the baseline and a fine-tuned dermoscopy encoder as the candidate. The existing `ml/train_dino_head.py` trains a classifier on frozen DINOv2 embeddings. A separately trained encoder may also supply predictions to this evaluation.
2. **Melanoma review.** Use `--review-label mel` for the seven-class dermoscopy cohort. Pick a false-alert budget for the review queue before examining the test set. The script learns a cutoff on validation and reports sensitivity and false alerts on test, including a flag count.
3. **Phone photos.** Run a separate comparison using an everyday skin-photo cohort and shared label definitions. Include healthy images from the same sources and devices as the labeled examples. If patient IDs are unavailable, document how related photos and duplicates were kept together.
4. **Calibration and abstention.** The evaluation fits a temperature and a minimum-confidence cutoff on validation. Compare coverage and answered-case accuracy together. The configured coverage target can differ from the resulting coverage on the independent test cohort.
5. **Synthetic augmentation.** Compare matched real-only and real-plus-synthetic candidates as separate `--scores` entries. Keep the encoder, split, class definitions, and training budget comparable. Keep all synthetic images out of the test cohort, along with any real images used to create them.

## Run

```bash
python ml/compare_release_models.py \
  --cohort dermoscopy \
  --cases held-out/dermoscopy.csv \
  --training-groups training-group-ids.csv \
  --scores current=predictions/current.csv \
  --scores candidate=predictions/candidate.csv \
  --review-label mel \
  --max-false-alert 0.10 \
  --min-coverage 0.90 \
  --output results/dermoscopy-release-evaluation.json
```

The specified thresholds are examples. Examine overall and balanced accuracy, macro F1, per-class support and recall, negative log likelihood, melanoma review sensitivity and false-alert rate, and coverage. Subgroup summaries include their sample and class counts. Small groups need more data before drawing strong conclusions. Report whether the exact packaged model was evaluated, and preserve the final test set for a frozen model comparison.
