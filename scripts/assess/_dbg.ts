import { visibleExpected } from "@/lib/grader/harness";
import { gradable } from "@/lib/assessment/private/quickkart";
async function main() {
  const exp = visibleExpected(gradable("t1_clean"), 873916370);
  const ids = exp.rows.map((r) => r[0]).sort();
  console.log(exp.rows.length, ids.slice(0, 8).join(","), exp.rows.find((r) => r[0] === 5537));
}
main();
