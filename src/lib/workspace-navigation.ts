/** Keep section selection consistent when opening a drill or feedback directly. */
export function workspaceSection(path: string): string {
  if (path === "/english-communication" || path.startsWith("/english-communication/"))
    return "/english-communication";
  if (
    [
      "/structure-your-answer",
      "/pronunciation-practice",
      "/control-your-pace",
      "/warm-up-chat",
      "/think-fast",
      "/mock-interviews",
      "/practice",
    ].some((route) => path === route || path.startsWith(`${route}/`))
  )
    return "/coaching";
  if (
    path === "/assessments" ||
    path.startsWith("/assessments/") ||
    path === "/assessment-reviews" ||
    path.startsWith("/assessment-reviews/") ||
    path === "/human-interviews" ||
    path.startsWith("/human-interviews/")
  )
    return "/assessments";
  // `/interview-start` can prepare either a mock interview or a formal assessment.
  // The route pathname alone cannot safely choose a parent, so leave it unselected.
  if (path === "/interview-start" || path.startsWith("/interview-start/")) return path;
  if (path === "/report-summary" || path.startsWith("/report-summary/")) return "/history";
  return path;
}
