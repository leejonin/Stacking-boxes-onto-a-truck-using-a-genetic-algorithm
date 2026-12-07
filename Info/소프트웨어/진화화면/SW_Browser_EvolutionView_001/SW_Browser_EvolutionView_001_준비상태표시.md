# SW_Browser_EvolutionView_001 — 준비상태표시

- 버전: v0.0.1
- 최초 작성·수정 일시: 2026-12-07 20:40:44 KST
- 지시자: 이종인
- 작업자: GPT-6 (Codex, 세부 모델 식별자 미확인) — 구현·검증·기록
- 대표 기능 ID: SW_Browser_EvolutionView_001
- 관련 기능 ID: SW_Browser_Evolution_001, SW_Browser_Packing_001, SW_Browser_EvolutionView_001, 001
- 상태: 구현·시험 완료, 원격 반영은 아래 계획의 후속 기록 참조

## 목적·목표·변경 전후

기본값/변경 입력 후 시작 상태에서 결과가 오래 나오지 않는 문제를 줄이고 진행·실패 원인을 구분할 수 있게 한다. 이전에는 상자 수에 비례한 시도 횟수만 있었고 실제 시간 상한이 없었다. 기본값의 절대 실행 불능은 재현되지 않았으며 100개에서 긴 첫 집단 탐색을 재현했다.

## 실제 처리·입력·출력·예외

초기 준비 화면에 실제 평가 횟수와 세대 경과 초를 표시한다. 입력 변경은 기존 start의 resolveBoxInput을 통해 반영하며 값을 바꾸고 다시 생성 버튼을 누르지 않아도 된다. 탐색 한도와 물리적으로 불가능한 계수의 메시지를 구분하고 오류 후 초기화·정상 재시작을 확인했다.

## 실제 구현

`src/workers/evolution.ts` (tick 끝과 오류 처리 발췌)

```typescript
              engine=startSupplyRound(engine,expanded,best);break;
            }
            flush();send('capacity',{message:engine.boxes.length>=MAX_BOXES?'누적 상자 한도 400개에 도달했습니다.':'현재 배치에서 최소 규격 상자를 넣을 추가 공간·상차 경로를 찾지 못했습니다.'});
          }
          flush();paused=true;send('state',{state:'완료'});return;
        }
        if(performance.now()>=until)break;
        iterator=engine.next();
      }
    } while(performance.now()<until);
    flush();
    if(engine.requireFullAllocation&&iterator&&performance.now()-lastProgressAt>250){lastProgressAt=performance.now();send('allocationProgress',{generation:engine.generation+1+generationOffset,boxes:engine.boxes.length,population:engine.settings.population,...engine.allocationProgress,evaluations:engine.evaluations+evaluationOffset,elapsedMs:searchBudget.elapsed()});}
    timer=setTimeout(tick,0);
  } catch(e) {
    flush();stopped=true;iterator=null;supplyIterator=null;
    if(pendingSupply&&e instanceof GenerationSearchExhaustedError){
      send('capacity',{incomplete:true,pendingIds:pendingSupply.boxes.map(b=>b.id),message:`자동 공급 ${pendingSupply.round}회차(${pendingSupply.boxes.length}개)에서 공간·작업 제약을 충족하는 집단을 탐색 한도 내에 찾지 못했습니다. 전체 작업 미완료이며 마지막 완료 회차 결과를 표시합니다. ${e.message}`});
      pendingSupply=null;send('state',{state:'완료'});return;
    }
    send('error',{message:e instanceof Error?e.message:String(e)});
```

## 검증·한계·참조

전체 129개 통과, 실패/취소/스킵 0, 172210.5204ms. 관련 33개와 새 실행제어 2개 시험도 통과했다. 로컬 실제 UI에서 기본값 진행, 24개/seed2026/집단6/2세대/감점3.5 완료, 일시정지·재개, 100개/seed731/집단4의 30초 한도, 불가능한 계수1 안내와 계수10 재시작 완료를 확인했다.

100개 표본의 전량 배치는 아직 보장하지 않는다. SW_Browser_Packing_Unresolved_004의 실제 책임 ID는 SW_Browser_Packing_001이다. 탐색 한도는 물리적 불가능 확정이 아니다. 계획 `Info/plan/2026-12-07/202635_시뮬레이션실행지연수정과배포_plan.md`, 작업 기록 `Info/소프트웨어/진화화면/SW_Browser_EvolutionView_001/day/2026-12-07_204044_SW_Browser_EvolutionView_001_실행지연수정.md`. 기술은 Info/기술환경.md의 TypeScript5.9.3/React19.2.0/Vite7.2.2/Node24.18.0/npm11.16.0이며 의존성 변경은 없다.

- 최근 수정 일시: 2026-12-07 20:46:19 KST


## 원격 반영·공개 UI 재검증 — 2026-12-07 20:46:19 KST

소스 main 커밋 `1fe0de5df5bcbefa749baaab78a99d6f09d2b17b` push 성공과 원격 SHA 일치를 확인했다. 기존 gh-pages 커밋 `6db8f2657672477cedae56f30b07bd6b2ef9a16f`의 Pages build는 built, [GitHub Actions 47812760288](https://github.com/leejonin/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/actions/runs/47812760288)는 completed/success였다. 공개 HTML/JS/CSS/Worker/GLB 6개가 HTTP200이며 로컬 빌드 해시와 일치했다.

공개 브라우저에서 기본값은5세대 준비·전량20개 하차를 확인했다. 24개/seed2026/집단6/2세대/이동 감점3.5는2/2세대,미적재0,하차24개,점수−318.2,점유깊이168cm/한도168.91cm였다. 100개/seed731/집단4는30초 한도·유효0/4·최대90/100개 안내를 표시했다. 그 오류 상태에서 초기화 없이 입력20개/seed2026으로 바꾸고 다시 실행하면2/2세대를 완료했다. 콘솔 error0. 다운로드 재검증은 이번 작업 범위에 포함하지 않았다.

129개 전체 회귀 통과(172210.5204ms), 신규 실행제어2개 최종 재검사 통과(36720.833ms), 빌드 통과. 실행 응답 개선과100개 표본의 해답 생성 성능은 구분하며 후자는 SW_Browser_Packing_Unresolved_004로 남긴다. 원격 범위는 검토한 소스·필수 선행 개선·이번 관련 기록이다. 이전 미커밋 Info·outputs·첨부 자료는 보존했다.

실제 페이지: https://leejonin.github.io/Stacking-boxes-onto-a-truck-using-a-genetic-algorithm/
