import "server-only";

/**
 * 서버 전용 환경 변수 접근. 이 모듈은 클라이언트 컴포넌트에서 import하면 빌드 오류가 난다.
 * 모델 ID는 반드시 환경 변수로만 지정한다 (코드에 모델명을 하드코딩하지 않음).
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`환경 변수 ${name}이(가) 설정되지 않았습니다.`);
  return value;
}

export const serverEnv = {
  openaiApiKey: () => required("OPENAI_API_KEY"),
  modelReview: () => required("OPENAI_MODEL_REVIEW"),
  modelSummary: () => required("OPENAI_MODEL_SUMMARY"),
  reasoningEffort: () => process.env.OPENAI_REASONING_EFFORT || undefined,
  lawApiOc: () => process.env.LAW_API_OC || undefined,
};
