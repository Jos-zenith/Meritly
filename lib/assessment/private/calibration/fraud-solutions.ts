/**
 * SERVER-ONLY calibration material for ml.fraud_imbalanced@1.0.0 (answer keys: keep private).
 * The prologue is shared parsing; each solution differs only in modelling choices.
 * expectFail = the PRIMARY case(s) a defect must fail; other failures are reported by calibration.
 */
import "server-only";

const PRE = String.raw`
import io, sys
import numpy as np
import pandas as pd
raw = sys.stdin.read()
a, b = raw.split("###SCORE###")
train = pd.read_csv(io.StringIO(a.strip()))
score = pd.read_csv(io.StringIO(b.strip()))
NUM = ["amount_inr", "account_age_days", "orders_last_30d", "device_change", "night_order", "city_tier", "avg_basket_inr"]
def features(df, cols=NUM):
    X = df[cols].copy()
    X["new_account"] = (df["account_age_days"].fillna(9999) < 30).astype(int)
    X["log_amount"] = np.log1p(df["amount_inr"])
    for m in ["card", "upi", "cod", "wallet"]:
        X["pm_" + m] = (df["payment_method"] == m).astype(int)
    return X
def emit(scores, threshold):
    out = pd.DataFrame({"order_id": score["order_id"], "fraud_score": np.clip(scores, 0, 1), "is_fraud": (scores >= threshold).astype(int)})
    out.to_csv(sys.stdout, index=False)
`;

/** Reference: imputation fit on train, balanced logistic regression, threshold at the review-capacity quantile of a stratified validation split. */
export const REFERENCE = PRE + String.raw`
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
X, y = features(train), train["is_fraud"]
Xtr, Xva, ytr, yva = train_test_split(X, y, test_size=0.25, stratify=y, random_state=0)
model = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=2000, random_state=0))
model.fit(Xtr, ytr)
va = model.predict_proba(Xva)[:, 1]
thr = float(np.quantile(va, 0.92))  # review capacity: flag the riskiest ~8% (validated, below the 10% cap)
model.fit(X, y)
emit(model.predict_proba(features(score))[:, 1], thr)
`;

/** Valid alternative: regularised gradient boosting (native missing-value support); threshold at the review-capacity quantile of validation scores, applied to the same fitted model. */
export const ALTERNATIVE = PRE + String.raw`
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import train_test_split
X, y = features(train), train["is_fraud"]
Xtr, Xva, ytr, yva = train_test_split(X, y, test_size=0.25, stratify=y, random_state=7)
clf = HistGradientBoostingClassifier(max_iter=150, learning_rate=0.05, max_depth=3, min_samples_leaf=40, l2_regularization=1.0, class_weight="balanced", random_state=7)
clf.fit(Xtr, ytr)
va = clf.predict_proba(Xva)[:, 1]
thr = float(np.quantile(va, 0.91))  # flag ~9% of orders
# No refit after choosing the threshold: refitting on all data shifts the score distribution.
emit(clf.predict_proba(features(score))[:, 1], thr)
`;

const LR = String.raw`
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
`;

export const MUTANTS: { id: string; defect: string; source: string; expectFail: string[] }[] = [
  { id: "uses_leaky_column", defect: "trains on chargeback_filed (post-order information)", expectFail: ["no_target_leakage"],
    source: PRE + LR + String.raw`
cols = NUM + ["chargeback_filed"]
model = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(class_weight="balanced", max_iter=2000, random_state=0))
model.fit(features(train, cols), train["is_fraud"])
s = model.predict_proba(features(score, cols).fillna(0))[:, 1]
emit(s, 0.5)
` },
  { id: "accuracy_optimised", defect: "unweighted model with the default 0.5 threshold (optimises accuracy)", expectFail: ["minority_detection"],
    source: PRE + LR + String.raw`
model = make_pipeline(SimpleImputer(strategy="median"), StandardScaler(), LogisticRegression(max_iter=2000, random_state=0))
model.fit(features(train), train["is_fraud"])
emit(model.predict_proba(features(score))[:, 1], 0.5)
` },
  { id: "flags_nothing", defect: "majority-class baseline", expectFail: ["beats_trivial_baseline", "minority_detection"],
    source: PRE + String.raw`
emit(np.zeros(len(score)), 0.5)
` },
  { id: "no_imputation", defect: "no missing-value handling (crashes on NaN)", expectFail: ["output_contract"],
    source: PRE + String.raw`
from sklearn.linear_model import LogisticRegression
model = LogisticRegression(class_weight="balanced", max_iter=2000, random_state=0)
model.fit(features(train), train["is_fraud"])
emit(model.predict_proba(features(score))[:, 1], 0.5)
` },
  { id: "unseeded_model", defect: "random forest without a fixed seed", expectFail: ["reproducible"],
    source: PRE + String.raw`
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
imp = SimpleImputer(strategy="median").fit(features(train))
clf = RandomForestClassifier(n_estimators=150, min_samples_leaf=5, class_weight="balanced_subsample", n_jobs=1)
clf.fit(imp.transform(features(train)), train["is_fraud"])
emit(clf.predict_proba(imp.transform(features(score)))[:, 1], 0.3)
` },
];
