/**
 * 아카라이브 데이터 요청 결과 캐시 유효 기간 (1분)
 */
const CACHE_DURATION = 60 * 1000;

/**
 * 타임아웃 처리가 포함된 비동기 Fetch 유틸리티
 * @param {string} url 요청 주소
 * @param {object} options fetch 옵션
 * @param {number} timeout 타임아웃 밀리초 (기본 10초)
 */
const fetchWithTimeout = async (url, options = {}, timeout = 10000) => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(id);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    return await response.text();
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
};

/**
 * 서비스 워커 메시지 리스너
 * Content Script로부터의 데이터 요청을 처리하고 아카라이브 데이터를 캐싱함
 */
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'fetchArca') {
    (async () => {
      const now = Date.now();
      
      /**
       * MV3 서비스 워커의 비활성화(Sleep) 상태를 고려하여 
       * 전역 변수 대신 chrome.storage.session을 사용하여 캐시 데이터를 유지함
       */
      let cache = { data: null, timestamp: 0 };
      try {
        const sessionData = await chrome.storage.session.get('arcaCache');
        if (sessionData && sessionData.arcaCache) {
          cache = sessionData.arcaCache;
        }
      } catch (e) {
        console.warn('Session storage inaccessible', e);
      }
      
      // 캐시 유효성 검증: 1분 이내의 데이터인 경우 서버 요청 없이 즉시 반환
      if (cache.data && (now - cache.timestamp < CACHE_DURATION)) {
        sendResponse({ success: true, htmlTexts: cache.data, cached: true });
        return;
      }

      /**
       * 내결함성(Fault Tolerance) 확보를 위해 Promise.allSettled를 사용하여 
       * 일부 페이지 요청이 실패하더라도 가용한 데이터를 최대한 확보함
       */
      const results = await Promise.allSettled([
        fetchWithTimeout('https://arca.live/b/namuhotnow?p=1'),
        fetchWithTimeout('https://arca.live/b/namuhotnow?p=2')
      ]);

      // 성공한(fulfilled) 응답 데이터만 추출
      const htmlTexts = results
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value);

      if (htmlTexts.length > 0) {
        // 성공한 데이터를 세션 스토리지에 캐싱 처리
        await chrome.storage.session.set({
          arcaCache: {
            data: htmlTexts,
            timestamp: Date.now()
          }
        });
        sendResponse({ success: true, htmlTexts, cached: false });
      } else {
        // 모든 병렬 요청이 실패한 경우 최종 에러 반환
        const firstError = results.find(r => r.status === 'rejected')?.reason;
        console.error('All fetches failed:', firstError);
        sendResponse({ success: false, error: firstError ? firstError.message : 'Unknown network failure' });
      }
    })();

    // 비동기 응답 처리를 위해 메시지 채널을 유지함
    return true;
  }
});
