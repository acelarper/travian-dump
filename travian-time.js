'use strict';
(() => {
  const TIME_URL = 'https://timeapi.io/api/time/current/zone?timeZone=UTC';
  const SAMPLE_COUNT = 5, MIN_SAMPLES = 3, REQUEST_TIMEOUT = 10000;
  const MAX_SYNC_UNCERTAINTY = 100;
  let requestNonce = null, requestSequence = 0;

  function parseServiceTimestamp(data) {
    if (!data || data.timeZone !== 'UTC' || typeof data.dateTime !== 'string') {
      throw new Error('Time source did not return a UTC timestamp.');
    }
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\.(\d{1,9})Z?$/.exec(data.dateTime);
    if (!match) throw new Error('Time source did not return a fractional-second timestamp.');
    const iso = `${match[1]}.${match[2].slice(0,3).padEnd(3,'0')}Z`;
    const epoch = Date.parse(iso);
    if (Number(match[1].slice(0,4)) < 1 || !Number.isFinite(epoch) || new Date(epoch).toISOString() !== iso) {
      throw new Error('Time source returned an invalid UTC date.');
    }
    return epoch;
  }

  function estimateCalibration(samples) {
    if (samples.length < MIN_SAMPLES) throw new Error(`Only ${samples.length}/${SAMPLE_COUNT} usable measurements; at least ${MIN_SAMPLES} are needed.`);
    const fastest = [...samples].sort((a,b) => a.rtt-b.rtt).slice(0,MIN_SAMPLES);
    const base = fastest.map(sample => sample.base).sort((a,b) => a-b)[1];
    const lower = Math.max(...fastest.map(sample => sample.base-sample.rtt/2-1));
    const upper = Math.min(...fastest.map(sample => sample.base+sample.rtt/2+1));
    if (lower > upper) throw new Error('Time samples disagree; a cached or unstable response cannot be trusted.');
    const estimate = {
      base, uncertainty:Math.max(...fastest.map(sample => sample.rtt/2+Math.abs(sample.base-base)))+1,
      rtt:fastest[0].rtt, samples:samples.length
    };
    // A single server timestamp cannot distinguish network latency from time spent processing the request.
    if (!Number.isFinite(estimate.base) || !Number.isFinite(estimate.uncertainty) || estimate.uncertainty > MAX_SYNC_UNCERTAINTY) {
      const error = new Error(`Time API response is too uncertain: estimated +/-${Math.ceil(estimate.uncertainty)} ms exceeds the +/-${MAX_SYNC_UNCERTAINTY} ms limit. Sync rejected.`);
      error.code = 'TIME_PRECISION';
      error.estimate = estimate;
      throw error;
    }
    return estimate;
  }

  async function measureTime(parentSignal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    parentSignal.addEventListener('abort',abort,{once:true});
    if (parentSignal.aborted) controller.abort();
    const timeout = setTimeout(abort,REQUEST_TIMEOUT);
    try {
      if (requestNonce === null) requestNonce = crypto.getRandomValues(new Uint32Array(2)).join('-');
      const url = new URL(TIME_URL);
      url.searchParams.set('_clock',`${requestNonce}-${++requestSequence}`);
      const start = performance.now();
      const response = await fetch(url,{
        mode:'cors',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal
      });
      if (!response.ok) throw new Error(`Time service returned HTTP ${response.status}.`);
      const body = await response.text();
      const end = performance.now(), rtt = end-start;
      if (rtt <= 0 || rtt > REQUEST_TIMEOUT) throw new Error('Measurement was delayed or the browser was suspended.');
      return {rtt,base:parseServiceTimestamp(JSON.parse(body))+.5-(start+end)/2};
    } catch (error) {
      if (controller.signal.aborted) throw new Error(parentSignal.aborted ? 'Synchronization interrupted.' : 'Time request timed out.');
      if (error instanceof TypeError) throw new Error('Time service unreachable (network or CORS).');
      if (error instanceof SyntaxError) throw new Error('Time service returned invalid JSON.');
      throw error;
    } finally {
      clearTimeout(timeout);
      parentSignal.removeEventListener('abort',abort);
    }
  }

  globalThis.TravianTime = Object.freeze({SAMPLE_COUNT,MIN_SAMPLES,REQUEST_TIMEOUT,MAX_SYNC_UNCERTAINTY,parseServiceTimestamp,estimateCalibration,measureTime});
})();
