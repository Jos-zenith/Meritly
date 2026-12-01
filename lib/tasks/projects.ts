/**
 * Library of evidence-producing roadmap items. The scheduler (lib/engine/roadmap.ts)
 * picks from here; the LLM may only re-phrase titles/whys, never add or reorder.
 *
 * graded = Meritly produces evidence automatically (hidden tests / rubric / viva).
 * artefact = Meritly cannot grade this yet: the student links an artefact and it
 *            is shown as "unverified" (it never raises a level).
 */
export interface Resource { title: string; url: string }

export interface LibraryItem {
  id: string;
  kind: "learn" | "evidence";
  title: string;
  targets: string[];
  est_hours: number;
  evidence_rule: string;
  verification: "graded" | "artefact" | "none";
  task_id?: string;
  resources?: Resource[];
  deliverable: string;
}

const R = {
  sqlbolt: { title: "SQLBolt interactive lessons", url: "https://sqlbolt.com/" },
  modeSql: { title: "Mode SQL tutorial", url: "https://mode.com/sql-tutorial/" },
  kaggleSql: { title: "Kaggle Learn: Intro to SQL", url: "https://www.kaggle.com/learn/intro-to-sql" },
  kaggleAdvSql: { title: "Kaggle Learn: Advanced SQL", url: "https://www.kaggle.com/learn/advanced-sql" },
  sqliteWindow: { title: "SQLite docs: window functions", url: "https://www.sqlite.org/windowfunctions.html" },
  sqliteNull: { title: "SQLite docs: NULL handling", url: "https://www.sqlite.org/nulls.html" },
  sqliteCore: { title: "SQLite docs: COALESCE and core functions", url: "https://www.sqlite.org/lang_corefunc.html" },
  invertedPyramid: { title: "NN/g: inverted pyramid writing", url: "https://www.nngroup.com/articles/inverted-pyramid/" },
  powerBi: { title: "Microsoft Learn: Power BI training", url: "https://learn.microsoft.com/en-us/training/powerplatform/power-bi" },
  tableau: { title: "Tableau free training videos", url: "https://www.tableau.com/learn/training" },
  excel: { title: "Microsoft Excel help & learning", url: "https://support.microsoft.com/en-us/excel" },
  pyTut: { title: "Python official tutorial", url: "https://docs.python.org/3/tutorial/" },
  pandas: { title: "pandas getting-started tutorials", url: "https://pandas.pydata.org/docs/getting_started/intro_tutorials/index.html" },
  kaggleViz: { title: "Kaggle Learn: Data Visualization", url: "https://www.kaggle.com/learn/data-visualization" },
  khanStats: { title: "Khan Academy: Statistics & probability", url: "https://www.khanacademy.org/math/statistics-probability" },
  mlCrash: { title: "Google Machine Learning Crash Course", url: "https://developers.google.com/machine-learning/crash-course" },
  sklearn: { title: "scikit-learn tutorials", url: "https://scikit-learn.org/stable/tutorial/index.html" },
  owaspApi: { title: "OWASP API Security Top 10", url: "https://owasp.org/API-Security/" },
  stripeIdem: { title: "Stripe: designing robust and predictable APIs with idempotency", url: "https://stripe.com/blog/idempotency" },
  skThreshold: { title: "scikit-learn: tuning the decision threshold", url: "https://scikit-learn.org/stable/modules/classification_threshold.html" },
  skPitfalls: { title: "scikit-learn: common pitfalls (data leakage)", url: "https://scikit-learn.org/stable/common_pitfalls.html" },
  fastai: { title: "fast.ai Practical Deep Learning", url: "https://course.fast.ai/" },
  pytorch: { title: "PyTorch tutorials", url: "https://pytorch.org/tutorials/" },
  hf: { title: "Hugging Face Learn", url: "https://huggingface.co/learn" },
  mdn: { title: "MDN: Learn web development", url: "https://developer.mozilla.org/en-US/docs/Learn" },
  mdnHttp: { title: "MDN: HTTP overview", url: "https://developer.mozilla.org/en-US/docs/Web/HTTP" },
  react: { title: "react.dev: Learn React", url: "https://react.dev/learn" },
  node: { title: "Node.js: Learn", url: "https://nodejs.org/en/learn" },
  spring: { title: "Spring guides", url: "https://spring.io/guides" },
  git: { title: "Pro Git book", url: "https://git-scm.com/book/en/v2" },
  docker: { title: "Docker: Get started", url: "https://docs.docker.com/get-started/" },
  fcc: { title: "freeCodeCamp curriculum", url: "https://www.freecodecamp.org/learn" },
  la: { title: "3Blue1Brown: Essence of linear algebra", url: "https://www.3blue1brown.com/topics/linear-algebra" },
};

export const LIBRARY: LibraryItem[] = [
  // ---------------- Data Analyst: graded
  { id: "learn.sql.joins", kind: "learn", title: "Joins and join grain", targets: ["sql.joins"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.sqlbolt, R.modeSql], deliverable: "Write down the grain (one row per what?) of every table in QuickKart." },
  { id: "learn.sql.aggregation", kind: "learn", title: "GROUP BY, SUM and pre-aggregation in CTEs", targets: ["sql.aggregation"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.kaggleSql, R.modeSql], deliverable: "Rewrite one query so every aggregate is computed in its own CTE." },
  { id: "learn.sql.aggregation_grain", kind: "learn", title: "Join fan-out: why totals inflate", targets: ["sql.aggregation_grain"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.modeSql, R.kaggleAdvSql], deliverable: "Count rows before and after each join for an order with 2 items and 2 refunds." },
  { id: "learn.sql.null_handling", kind: "learn", title: "NULL semantics and COALESCE", targets: ["sql.null_handling"], est_hours: 1, evidence_rule: "none (learning)", verification: "none", resources: [R.sqliteNull, R.sqliteCore], deliverable: "List three expressions that silently become NULL." },
  { id: "learn.sql.window_functions", kind: "learn", title: "Window functions: LAG, ROW_NUMBER, running totals", targets: ["sql.window_functions"], est_hours: 3, evidence_rule: "none (learning)", verification: "none", resources: [R.sqliteWindow, R.kaggleAdvSql], deliverable: "Compute month-over-month change for one category by hand, then with LAG()." },
  { id: "learn.data_cleaning.dedup", kind: "learn", title: "De-duplication patterns", targets: ["data_cleaning.dedup"], est_hours: 1, evidence_rule: "none (learning)", verification: "none", resources: [R.modeSql], deliverable: "Find duplicated order_ids in QuickKart with GROUP BY ... HAVING COUNT(*) > 1." },
  { id: "learn.data_validation", kind: "learn", title: "Validation rules and quarantining bad rows", targets: ["data_validation"], est_hours: 1, evidence_rule: "none (learning)", verification: "none", resources: [R.modeSql], deliverable: "Write 3 validation checks you would run before trusting a revenue table." },
  { id: "learn.business_logic.filters", kind: "learn", title: "Turning business rules into filters", targets: ["business_logic.filters"], est_hours: 1, evidence_rule: "none (learning)", verification: "none", resources: [R.modeSql], deliverable: "Translate the 'valid order' definition into WHERE clauses, one per rule." },
  { id: "learn.communication.stakeholder", kind: "learn", title: "Writing for an ops lead: answer first", targets: ["communication.stakeholder", "problem_framing"], est_hours: 1, evidence_rule: "none (learning)", verification: "none", resources: [R.invertedPyramid], deliverable: "Rewrite a paragraph so the first sentence is the answer and the second the number behind it." },

  { id: "ev.t1", kind: "evidence", title: "QuickKart T1: clean the orders", targets: ["data_cleaning.dedup", "sql.null_handling", "business_logic.filters", "data_validation"], est_hours: 1, evidence_rule: "L1 (foundation assessment): pass every hidden test tagged with the competency (3 unseen datasets); L2 for these comes from T2", verification: "graded", task_id: "t1_clean", deliverable: "A query that passes the hidden tests." },
  { id: "ev.t2", kind: "evidence", title: "QuickKart T2: net revenue by category", targets: ["sql.joins", "sql.aggregation", "sql.aggregation_grain", "sql.null_handling", "data_cleaning.dedup", "business_logic.filters", "sql.window_functions"], est_hours: 1.5, evidence_rule: "L2: pass every hidden test tagged with the competency (3 unseen datasets)", verification: "graded", task_id: "t2_revenue", deliverable: "A query that passes the hidden tests (stretch: month-over-month with LAG)." },
  { id: "ev.t3", kind: "evidence", title: "QuickKart T3: explain it to the ops head", targets: ["communication.stakeholder", "problem_framing"], est_hours: 0.5, evidence_rule: "AI-assessed rubric: provisional until a reviewer accepts it; once accepted it can support L2", verification: "graded", task_id: "t3_explain", deliverable: "A 150-word note grounded in your own T2 numbers." },
  { id: "ev.audit", kind: "evidence", title: "Audit an AI-written revenue query", targets: ["sql.null_handling", "sql.aggregation_grain", "business_logic.filters"], est_hours: 1, evidence_rule: "AI-verified: fix all 3 planted defects (witness datasets) and find at least 2 unaided", verification: "graded", task_id: "a1_revenue_audit", deliverable: "A corrected query plus a one-line explanation per defect." },
  { id: "ev.project.cohort", kind: "evidence", title: "Generated project: retention cohort on fresh QuickKart data", targets: ["sql.window_functions", "sql.aggregation"], est_hours: 3, evidence_rule: "L2: pass the hidden tests of a freshly generated dataset", verification: "graded", task_id: "t2_revenue", deliverable: "Use 'Generate a project' to get a new seeded dataset and brief." },

  // ---------------- skills Meritly cannot grade yet (artefact = unverified)
  { id: "learn.excel", kind: "learn", title: "Excel: lookups, pivot tables, cleaning", targets: ["excel"], est_hours: 3, evidence_rule: "none (learning)", verification: "none", resources: [R.excel], deliverable: "Rebuild the T2 revenue table as a pivot table." },
  { id: "ev.excel", kind: "evidence", title: "Excel artefact: QuickKart pivot workbook", targets: ["excel"], est_hours: 2, evidence_rule: "Artefact link (unverified: no graded Excel task yet)", verification: "artefact", deliverable: "A shared workbook with a pivot of net revenue by category and month." },
  { id: "learn.power_bi", kind: "learn", title: "Power BI: model, measures, one dashboard", targets: ["power_bi"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.powerBi], deliverable: "Load QuickKart CSVs and define a Net Revenue measure." },
  { id: "ev.power_bi", kind: "evidence", title: "Power BI artefact: QuickKart revenue dashboard", targets: ["power_bi", "data_visualization"], est_hours: 3, evidence_rule: "Artefact link (unverified: no graded BI task yet)", verification: "artefact", deliverable: "A published report with net revenue by category, MoM change, refund rate." },
  { id: "learn.tableau", kind: "learn", title: "Tableau basics", targets: ["tableau"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.tableau], deliverable: "Recreate one QuickKart chart in Tableau Public." },
  { id: "learn.data_visualization", kind: "learn", title: "Choosing the right chart", targets: ["data_visualization"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.kaggleViz], deliverable: "Sketch 3 charts for the ops head and pick one, with a reason." },
  { id: "learn.python", kind: "learn", title: "Python fundamentals", targets: ["python"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.pyTut], deliverable: "Write a script that reads a CSV and prints category totals." },
  { id: "learn.pandas", kind: "learn", title: "pandas: groupby, merge, cleaning", targets: ["pandas"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.pandas], deliverable: "Reproduce T2 in pandas and compare with your SQL result." },
  { id: "ev.pandas", kind: "evidence", title: "Notebook artefact: T2 in pandas", targets: ["pandas", "python"], est_hours: 2, evidence_rule: "Artefact link (unverified: no graded Python task yet)", verification: "artefact", deliverable: "A notebook whose output matches your graded SQL result." },
  { id: "learn.statistics", kind: "learn", title: "Descriptive stats and A/B test basics", targets: ["statistics"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.khanStats], deliverable: "Explain a p-value in two sentences to an ops lead." },
  { id: "learn.math", kind: "learn", title: "Linear algebra & probability refresh", targets: ["math"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.la, R.khanStats], deliverable: "Work through one chapter and summarise it in 5 bullet points." },
  { id: "learn.machine_learning", kind: "learn", title: "ML foundations: train/test, metrics, overfitting", targets: ["machine_learning", "scikit_learn"], est_hours: 5, evidence_rule: "none (learning)", verification: "none", resources: [R.mlCrash, R.sklearn], deliverable: "Train a baseline classifier and report precision/recall, not just accuracy." },
  { id: "ev.machine_learning", kind: "evidence", title: "ML artefact: imbalanced-classification notebook", targets: ["machine_learning", "scikit_learn"], est_hours: 4, evidence_rule: "Artefact link (unverified: full ML pathway coming)", verification: "artefact", deliverable: "A notebook that explains why accuracy misleads on imbalanced data." },
  { id: "learn.deep_learning", kind: "learn", title: "Deep learning in practice", targets: ["deep_learning", "dl_frameworks"], est_hours: 6, evidence_rule: "none (learning)", verification: "none", resources: [R.fastai, R.pytorch], deliverable: "Fine-tune a small image or text model." },
  { id: "learn.genai", kind: "learn", title: "LLM apps: prompting, RAG, evaluation", targets: ["genai", "nlp"], est_hours: 5, evidence_rule: "none (learning)", verification: "none", resources: [R.hf], deliverable: "Build a small RAG demo and write down 3 failure cases." },
  { id: "learn.html_css", kind: "learn", title: "HTML & CSS layout", targets: ["html_css"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.mdn, R.fcc], deliverable: "Build a responsive page from a screenshot." },
  { id: "learn.javascript", kind: "learn", title: "JavaScript: DOM, async, fetch", targets: ["javascript", "typescript"], est_hours: 5, evidence_rule: "none (learning)", verification: "none", resources: [R.mdn], deliverable: "Fetch JSON from a public API and render it." },
  { id: "learn.react", kind: "learn", title: "React: components, state, effects", targets: ["react", "frontend_frameworks"], est_hours: 5, evidence_rule: "none (learning)", verification: "none", resources: [R.react], deliverable: "Build a filterable list like this page's role cards." },
  { id: "ev.react", kind: "evidence", title: "Frontend artefact: deployed filterable job board", targets: ["react", "javascript", "html_css"], est_hours: 4, evidence_rule: "Artefact link (unverified: full frontend pathway coming)", verification: "artefact", deliverable: "A deployed app with filters, loading and empty states." },
  { id: "learn.api_security", kind: "learn", title: "Authentication, authorisation and object ownership", targets: ["api_security"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.owaspApi], deliverable: "List every route in a service you know and write which user may call it and which records they may touch." },
  { id: "learn.system_design.consistency", kind: "learn", title: "Idempotent writes and all-or-nothing updates", targets: ["system_design"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.stripeIdem], deliverable: "Describe what happens to stock and orders when a client retries a create request after a timeout, and how a key prevents duplicates." },
  { id: "learn.ml.model_evaluation", kind: "learn", title: "Metrics and thresholds for imbalanced classes", targets: ["ml.model_evaluation"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.skThreshold], deliverable: "For one model, tabulate recall and the share of items flagged at five thresholds and pick one for a stated review capacity." },
  { id: "learn.ml.feature_engineering", kind: "learn", title: "Target leakage and honest features", targets: ["ml.feature_engineering"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.skPitfalls], deliverable: "For each column in a dataset, write when its value becomes known relative to the prediction moment." },
  { id: "learn.rest_api", kind: "learn", title: "HTTP & REST APIs", targets: ["rest_api"], est_hours: 3, evidence_rule: "none (learning)", verification: "none", resources: [R.mdnHttp], deliverable: "Document 5 status codes with when you'd return each." },
  { id: "learn.nodejs", kind: "learn", title: "Node.js + Express API", targets: ["nodejs"], est_hours: 5, evidence_rule: "none (learning)", verification: "none", resources: [R.node], deliverable: "A CRUD API with validation and error handling." },
  { id: "ev.backend", kind: "evidence", title: "Backend artefact: orders API with tests", targets: ["rest_api", "nodejs", "java", "spring", "databases", "testing"], est_hours: 5, evidence_rule: "Artefact link (unverified: full backend pathway coming)", verification: "artefact", deliverable: "A repo with an orders API, tests and a README." },
  { id: "learn.java", kind: "learn", title: "Java & Spring Boot basics", targets: ["java", "spring", "oop"], est_hours: 6, evidence_rule: "none (learning)", verification: "none", resources: [R.spring], deliverable: "A Spring Boot REST endpoint backed by a database." },
  { id: "learn.git", kind: "learn", title: "Git workflow", targets: ["git"], est_hours: 2, evidence_rule: "none (learning)", verification: "none", resources: [R.git], deliverable: "Branch, commit, open a PR on your own project." },
  { id: "learn.devops", kind: "learn", title: "Docker & Linux essentials", targets: ["devops", "cloud"], est_hours: 4, evidence_rule: "none (learning)", verification: "none", resources: [R.docker], deliverable: "Containerise one of your projects." },
];

/** Fallback for skills with no curated item: a learning item using the taxonomy label. */
export function genericLearn(skill: string, label: string): LibraryItem {
  return { id: `learn.${skill}`, kind: "learn", title: `${label}: fundamentals`, targets: [skill], est_hours: 3, evidence_rule: "none (learning)", verification: "none", resources: [R.fcc], deliverable: `Build one small artefact that uses ${label}.` };
}

/** Opportunity-prep items appended once gaps are scheduled ("Prepare for opportunities"). */
export const PREP_ITEMS: LibraryItem[] = [
  { id: "prep.viva", kind: "evidence", title: "Defend your strongest artefact (viva)", targets: [], est_hours: 0.5, evidence_rule: "L3: a passed viva on a graded submission, accepted by a reviewer", verification: "graded", deliverable: "Three answers that reference your own query." },
  { id: "prep.jd_match", kind: "evidence", title: "Paste 5 live JDs and check your evidence match", targets: [], est_hours: 1, evidence_rule: "none: produces a shortlist of JDs where you meet most requirements", verification: "none", deliverable: "A shortlist of roles to apply to, with the evidence for each requirement." },
  { id: "prep.passport", kind: "evidence", title: "Publish your evidence passport and add it to applications", targets: [], est_hours: 0.5, evidence_rule: "none", verification: "none", deliverable: "A public passport link on your resume and LinkedIn." },
];
