declare module "linkedin-jobs-api" {
  const linkedIn: { query(q: Record<string, unknown>): Promise<Record<string, unknown>[]> };
  export default linkedIn;
}
