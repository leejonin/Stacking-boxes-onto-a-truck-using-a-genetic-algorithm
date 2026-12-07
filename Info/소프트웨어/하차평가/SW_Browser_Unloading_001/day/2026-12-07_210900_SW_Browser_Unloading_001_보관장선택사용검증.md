# 상자 보관장 선택 사용 검증

- 버전v0.0.1/최초생성·수정·작업2026-12-07 21:09 KST
- 지시자이종인/작업자GPT-6(Codex, 세부 모델 식별자 미확인)
- 대표SW_Browser_Unloading_001/관련SW_Browser_Loading_001,SW_Browser_Packing_001,SW_Browser_Arrival_001
- 목적·목표: 보관강제가아닌선택사용요구에대해현재상하차동작을같은2개상자로검증한다.
- 개요·용어: 보관은반출후복귀할상자를외부유한바닥에두는것.완료수에서제외하는의미아님.
- 실제코드: loading.simulateLoading의storagePosition/점유배열/이벤트와priorityUnloadSteps.pending의차이검사.코드전체·입출력은아래보고서/부록참조.
- 결과: 상차[1,2]는창고70폭성공/69폭실패,상차[2,1]는둘다보관없이성공.우선순하차는둘다임시반출후성공하여물리보관용량미검사확인.
- 전후: 선택사용구현상태미확인→상차선택사용확인·하차유한보관미반영확인.제품코드변경없음.
- 남은문제SW_Browser_Unloading_Unresolved_002. 기술환경Info/기술환경.md.
- 계획 Info/plan/2026-12-07/210225_100개첫세대실패원인검증_plan.md
- 상세·재현코드·증거 Info/report/2026-12-07/210608_100개첫세대실패심층검증_report.md §10
