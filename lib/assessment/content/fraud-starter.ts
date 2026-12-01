/** PUBLIC starter for ml.fraud_imbalanced@1.0.0: parsing and output only; the modelling is the task. */
export const FRAUD_STARTER = String.raw`import io
import sys

import numpy as np
import pandas as pd

raw = sys.stdin.read()
train_text, score_text = raw.split("###SCORE###")
train = pd.read_csv(io.StringIO(train_text.strip()))
score = pd.read_csv(io.StringIO(score_text.strip()))

# TODO: inspect the data, prepare features, train a classifier, choose a threshold.
# Read the data dictionary in the brief before choosing features.

fraud_score = np.zeros(len(score))          # replace with your model's probabilities
is_fraud = (fraud_score >= 0.5).astype(int)  # replace with your threshold

out = pd.DataFrame({"order_id": score["order_id"], "fraud_score": fraud_score, "is_fraud": is_fraud})
out.to_csv(sys.stdout, index=False)
`;
