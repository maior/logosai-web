/**
 * 다단계 워크플로우 agent_results 에서 마지막 stage 항목만 선별.
 *
 * 🎯 CRITICAL 동기화: logos_api 의 chat_service.extract_display_content /
 * orchestrator_service._shape_final_content 와 동일 규칙 — 세 곳이 항상 같이
 * 바뀌어야 스트리밍 표시·DB 저장·최종 result 가 일치한다.
 *
 * 규칙:
 *   - stage_id 종류 >= 2 → 마지막(최대) stage 항목만 (마지막 stage 가
 *     핸드오프 계약상 이전 결과를 이미 종합)
 *   - 단일 stage / stage_id 없는 항목 존재(직접 ACP 경로) / 빈 배열 → 원본 그대로
 *   - forceFull=true (metadata.result_evaluation.fallback_to_full — 쿼리 기반
 *     평가가 마지막 stage 답을 불충분 판정) → 다단계여도 원본 그대로
 */
export function filterLastStage(agentResults, forceFull = false) {
  if (forceFull) return agentResults;
  if (!Array.isArray(agentResults) || agentResults.length === 0) return agentResults;
  const stages = agentResults.map((ar) =>
    ar && ar.stage_id !== undefined && ar.stage_id !== null ? ar.stage_id : null
  );
  if (stages.some((s) => s === null)) return agentResults;
  if (new Set(stages).size < 2) return agentResults;
  const last = Math.max(...stages);
  return agentResults.filter((ar) => ar.stage_id === last);
}
