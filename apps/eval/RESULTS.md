# Evaluation results

Aggregate metrics of local evaluation runs. The numbers come from the maintainer's own ratings of real postings (the private dataset), not from a public benchmark: they say how well a stage ranks for one person's profile and criteria, and may not carry over to anyone else.

A row holds the stage, a variant label, the metrics with their K, the names of the models, the run date and the size of the dataset (ratings and distinct postings). It holds no posting, no rating of a posting, no profile and no criteria text. Produce it with `npm run results-table` (see the README of `apps/eval`).

| Date | Stage | Variant | K (recall/precision/nDCG) | Recall | Precision | nDCG | MRR | Models | Labels | Postings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |

<!-- throwaway demo: pin guard -->
