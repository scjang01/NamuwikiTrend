(function () {
  /** @type {Map<string, string>} 아카라이브 게시글 키워드-링크 매핑 맵 */
  let arcaPostMap = new Map();
  /** @type {boolean} 데이터 페칭 상태 플래그 */
  let isFetching = false;
  /** @type {string|null} 데이터 페칭 에러 메시지 */
  let fetchError = null;

  /**
   * 문자열 정규화 (Normalization)
   * 1. 나무위키 실검 순위 번호 (예: "1. ") 제거
   * 2. 아카라이브 게시글 말머리 (예: "[정보]") 제거
   * 3. 키워드 부가정보 괄호 (예: "(배우)", "[IT]") 제거
   * @param {string} text 원본 텍스트
   * @returns {string} 정규화된 키워드
   */
  function normalize(text) {
    if (!text) return '';

    // 줄바꿈 및 연속된 공백을 단일 공백으로 치환하고 양끝 공백 제거 (ArcaLive 제목 줄바꿈 대응)
    let targetText = text.replace(/\s+/g, ' ').trim();

    // 순위 번호 패턴 제거 (보수적 매칭: 숫자 + 온점 + 공백)
    targetText = targetText.replace(/^\d+\.\s+/, '');

    // 게시글 제목 맨 앞의 말머리 패턴 제거 ( [말머리], (말머리), 말머리) )
    targetText = targetText.replace(/^\[.*?\]\s*/, ''); // [정보]
    targetText = targetText.replace(/^.*?\)\s+/, '');  // 🎙️인방 커뮤) , (커뮤) 

    // 키워드 맨 끝에 위치한 부가정보 괄호만 정교하게 제거 (예: "아이유(가수)" -> "아이유")
    // 문자열 중간의 괄호(예: C++(언어) 등)를 과도하게 자르는 현상 방지
    let cleaned = targetText.replace(/\s*\([^)]*\)\s*$/, '').replace(/\s*\[[^\]]*\]\s*$/, '');

    return cleaned.toLowerCase().trim();
  }

  /**
   * 아카라이브 실검챈 데이터를 백그라운드로부터 수신하여 파싱
   * 게시글 제목의 쉼표(,) 구분자를 기준으로 다중 키워드 매핑을 수행함
   */
  async function fetchAndParseArca() {
    if (isFetching) return;
    isFetching = true;

    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'fetchArca' }, (response) => {
        if (response && response.success) {
          const parser = new DOMParser();
          const tempMap = new Map();

          response.htmlTexts.forEach(htmlText => {
            const doc = parser.parseFromString(htmlText, 'text/html');
            // 공지사항을 제외한 일반 게시글 로우(vrow) 선택
            const rows = doc.querySelectorAll('.vrow:not(.notice)');

            rows.forEach(row => {
              const titleEl = row.querySelector('.title');
              if (!titleEl) return;

              const rawTitle = titleEl.innerText.trim();
              const href = row.getAttribute('href');
              if (!href) return;
              const link = 'https://arca.live' + href;

              // 쉼표로 구분된 다중 키워드 처리
              const keywords = rawTitle.split(',');
              keywords.forEach(kw => {
                const normKw = normalize(kw);
                // 최신글(리스트 상단) 우선 매핑 (Idempotent Map Insertion)
                if (normKw && !tempMap.has(normKw)) {
                  tempMap.set(normKw, link);
                }
              });
            });
          });

          if (tempMap.size > 0) {
            arcaPostMap = tempMap;
            console.log('ArcaLive post map updated:', arcaPostMap);
          }
          fetchError = null;
        } else {
          fetchError = response ? response.error : 'Unknown network failure';
          console.error('Failed to fetch Arca data:', fetchError);
        }
        isFetching = false;
        resolve();
      });
    });
  }

  /**
   * 버튼 요소의 상태(링크 여부, 툴팁 등)를 최신화
   * 데이터 속성(data-last-*)을 활용하여 불필요한 DOM 업데이트를 방지함
   * @param {HTMLElement} btn 버튼 요소
   * @param {string} rawText 원본 키워드 텍스트
   */
  function updateButtonState(btn, rawText) {
    const keyword = normalize(rawText);
    if (!keyword) return;

    const link = arcaPostMap.get(keyword);

    // 성능 최적화: 키워드와 링크 상태가 동일하면 렌더링 건너뜀
    const lastKeyword = btn.getAttribute('data-last-keyword');
    const lastLink = btn.getAttribute('data-last-link');
    // 에러 상태인 경우 link는 undefined이므로, 상태 구분을 위해 에러 여부도 함께 체크
    const currentLinkState = fetchError ? 'error' : String(link);
    if (lastKeyword === keyword && lastLink === currentLinkState) return;

    // [핵심] mousedown에서 preventDefault를 호출하여 검색 입력창의 포커스 해제(blur)를 방지
    // 이것이 없으면: mousedown → 검색창 blur → 드롭다운 닫힘 → click 이벤트 발생(이미 닫힌 뒤)
    btn.onmousedown = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    btn.onpointerdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    // 기존 클래스 초기화
    btn.classList.remove('no-result', 'error-result');
    btn.textContent = '';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'icon';

    if (link) {
      iconSpan.textContent = '이유';
      btn.appendChild(iconSpan);
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        window.open(link, '_blank');
      };
      btn.title = `"${rawText}" 화제 이유 확인 (아카라이브)`;
      btn.setAttribute('data-last-link', currentLinkState);
    } else if (fetchError) {
      iconSpan.textContent = '!';
      btn.appendChild(iconSpan);
      btn.classList.add('error-result');
      btn.title = `데이터를 불러오는 데 실패했습니다.\n(${fetchError})`;
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
      btn.setAttribute('data-last-link', currentLinkState);
    } else {
      iconSpan.textContent = '?';
      btn.appendChild(iconSpan);
      btn.classList.add('no-result');
      btn.title = '아직 등록된 화제 이유가 없습니다.';
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
      btn.setAttribute('data-last-link', currentLinkState);
    }

    btn.setAttribute('data-last-keyword', keyword);
  }

  /**
   * 요소의 자식 노드 중 순수 텍스트 노드만 추출하여 반환
   * @param {HTMLElement} element 
   * @returns {string} 추출된 텍스트
   */
  function getKeywordText(element) {
    let text = '';
    element.childNodes.forEach(node => {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
      }
    });
    return text.trim();
  }

  /**
   * 나무위키 실시간 검색어 영역을 탐색하여 버튼 주입 및 업데이트 수행
   */
  function injectButtons() {
    // 데스크톱: 사이드바 실시간 검색어 영역 (형제 노드 주입)
    document.querySelectorAll('a[href^="/Go?q="]').forEach(item => {
      // 헤더 검색창 등 제외
      if (item.closest('header') || item.closest('[class*="Header"]')) return;

      // 11번째 이후 항목(슬라이더 애니메이션용 클론) 방지
      const li = item.closest('li');
      if (li && li.parentElement) {
        // 부모(ul) 내에서의 순서 확인
        const index = Array.from(li.parentElement.children).indexOf(li);
        if (index >= 10) {
          // 이미 버튼이 주입되어 있다면 제거 (클론 항목 정렬 방해 방지)
          const existingBtn = item.nextElementSibling;
          if (existingBtn && existingBtn.classList.contains('arca-linker-btn')) {
            existingBtn.remove();
          }
          return;
        }
      }

      const rawText = item.innerText.trim();
      // 순수 숫자(순위)만 있는 경우 제외
      if (!rawText || /^\d+$/.test(rawText)) return;

      let btn = item.nextElementSibling;
      if (!btn || !btn.classList.contains('arca-linker-btn')) {
        btn = document.createElement('button');
        btn.className = 'arca-linker-btn';
        item.insertAdjacentElement('afterend', btn);
      }
      
      // 컨테이너 클래스 추가 (정렬용)
      if (item.parentElement) {
        item.parentElement.classList.add('arca-linker-container');
      }
      
      updateButtonState(btn, rawText);
    });

    // 모바일: 검색창 드롭다운 실시간 검색어 영역 (자식 노드 주입)
    // 나무위키 검색 드롭다운은 href="#" 형태를 가짐
    document.querySelectorAll('a[href="#"]').forEach(item => {
      const rawText = getKeywordText(item);
      if (!rawText || /^\d+$/.test(rawText)) return;

      let btn = item.querySelector('.arca-linker-btn');
      if (!btn) {
        btn = document.createElement('button');
        btn.className = 'arca-linker-btn';
        item.appendChild(btn);
      }
      
      // 컨테이너 클래스 추가 (정렬용)
      item.classList.add('arca-linker-container');
      
      updateButtonState(btn, rawText);
    });
  }

  /**
   * 익스텐션 초기화 및 감시(Observer) 설정
   */
  async function init() {
    console.log('Namuwiki ArcaLinker initialized');
    await fetchAndParseArca();
    injectButtons();

    /**
     * DOM 변화 감지 로직 (디바운싱 적용)
     * 무한 루프 방지를 위해 주입된 버튼 자체의 변경은 무시함
     */
    let debounceTimer;
    const observer = new MutationObserver((mutations) => {
      let shouldUpdate = false;
      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          const isOwnButton = Array.from(mutation.addedNodes).some(node =>
            node.nodeType === Node.ELEMENT_NODE && node.classList.contains('arca-linker-btn')
          );
          if (!isOwnButton) {
            shouldUpdate = true;
            break;
          }
        }
      }
      if (shouldUpdate) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          injectButtons();
        }, 200);
      }
    });

    // 감시 대상: 가능한 좁은 범위(Namuwiki 앱 루트 컨테이너)를 선택하여 성능 최적화
    const targetNode = document.querySelector('#app') || document.querySelector('div[data-reactroot]') || document.body;
    observer.observe(targetNode, {
      childList: true,
      subtree: true
    });

    // 5분 주기로 아카라이브 데이터 폴링(Polling) 수행
    setInterval(async () => {
      await fetchAndParseArca();
      injectButtons();
    }, 5 * 60 * 1000);
  }

  if (location.hostname.includes('namu.wiki')) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})();
