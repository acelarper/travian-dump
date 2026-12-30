'use strict';
(() => {
  const { SERVER, integer, parseCoordinates, parseTravcoPageClock, parseTravcoTimestamp, normalizeClockTime } = globalThis.TravianDefence;
  const INPUT_LIMIT = 2 * 1024 * 1024;
  const fieldPattern = /^(Target|Alliance|Village|Travel duration|Speed|TS|Impact time|Send time|Confirmed impact time)\s*:\s*(.*)$/i;
  const originPattern = /^(.*?)\s*\[\s*([+\-\u2212]?\d+)\s*[/|]\s*([+\-\u2212]?\d+)\s*\]$/;
  const datePattern = /^\d{1,2}\.\d{1,2}\.(?:\d{4}\.?)?\s*(?:UTC|Z)?$/i;
  const orderHeader = /^[ \t]*Send\s+in\s+Target\s+Attack\s+Travel\s+Landing\s+Your\s+note\s+Actions[ \t]*(?:\n|$)/im;
  const roundedTravelPattern = /^(?:(\d+)\s*d(?:ays?)?\s*)?(?:(\d+)\s*h(?:ours?)?\s*)?(?:(\d+)\s*(?:min(?:utes?)?|m)\s*)?(?:(\d+)\s*(?:s|sec(?:onds?)?)\s*)?$/i;

  function parseTravel(value) {
    const match = /^(\d+):([0-5]\d):([0-5]\d)(?:\.(\d{1,3}))?$/.exec(value);
    if (!match) throw new Error('Travel duration must be HH:MM:SS, optionally .mmm.');
    return integer(Number(match[1])*3600000+Number(match[2])*60000+Number(match[3])*1000+
      Number((match[4] || '').padEnd(3,'0')),0,366*86400000,'Travel duration');
  }

  function cleanName(value,name,allowEmpty = false) {
    const text = value.trim();
    if ((!allowEmpty && !text) || text.length > 200 || /[\u0000-\u001f\u007f]/.test(text)) throw new Error(`Invalid ${name}.`);
    return text;
  }

  function classifyOrders(orders) {
    if (orders.length > 30 || orders.some(line => line.length > 500)) throw new Error('Attack instructions are too long.');
    const type = orders[0] || '';
    const fake = /\bFAKE\b/i.test(type), real = /\bREAL\b/i.test(type);
    if (fake && real) throw new Error('Attack info contains both FAKE and REAL.');
    const kind = fake ? 'fake' : real || /^CONQUEST$/i.test(type) ? 'real' : 'unknown';
    // Preserve stored Sent keys when recognizing a previously unclassified attack type.
    const previousType = orders.find(line => /\b(?:FAKE|REAL)\b/i.test(line)) || type;
    const identityKind = /\bFAKE\b/i.test(previousType) ? 'fake' : /\bREAL\b/i.test(previousType) ? 'real' : 'unknown';
    return {kind,identityKind};
  }

  function parseRow(lines,sourceMs,index) {
    const origin = originPattern.exec(lines[0]);
    const from = { ...parseCoordinates(`${origin[2]}|${origin[3]}`), label:cleanName(origin[1],'origin village') };
    const fields = new Map(), orders = [];
    for (let i=1;i<lines.length;i++) {
      const field = fieldPattern.exec(lines[i]);
      if (!field) {
        if (!/^\d+:[0-5]\d:[0-5]\d(?:\.\d{1,3})?$/.test(lines[i]) && !/^(?:Send|Attack info)$/i.test(lines[i])) orders.push(lines[i]);
        continue;
      }
      const name = field[1].toLowerCase();
      if (fields.has(name)) throw new Error(`More than one ${field[1]} was found.`);
      let value = field[2].trim();
      if (!value && lines[i+1] && !fieldPattern.test(lines[i+1])) value = lines[++i];
      if (/^(?:impact time|send time|confirmed impact time)$/.test(name) && /,\s*$/.test(value) && datePattern.test(lines[i+1] || '')) {
        value += ' '+lines[++i];
      }
      fields.set(name,value);
    }
    const required = name => {
      const value = fields.get(name);
      if (!value) throw new Error(`Missing ${name}.`);
      return value;
    };
    const player = cleanName(required('target'),'target player');
    const alliance = cleanName(fields.get('alliance') || '','target alliance',true);
    const to = { ...parseCoordinates(required('village').replace(/\//g,'|')), label:player };
    const travelMs = parseTravel(required('travel duration'));
    const sendMs = parseTravcoTimestamp(required('send time'),sourceMs);
    const arrivalMs = parseTravcoTimestamp(required('impact time'),sourceMs);
    if (sendMs+travelMs !== arrivalMs) throw new Error('Send time + travel duration does not match impact time. Check the copied timings.');
    const speedText = fields.get('speed');
    const speed = speedText === undefined ? null : Number(speedText.replace(',','.'));
    if (speedText !== undefined && (!/^\d+(?:[.,]\d+)?$/.test(speedText) || !(speed > 0) || speed > 1000)) throw new Error('Invalid troop speed.');
    const tsText = fields.get('ts');
    const ts = tsText === undefined ? null : integer(/^\d+$/.test(tsText) ? Number(tsText) : NaN,0,20,'Tournament Square level');
    const {kind,identityKind} = classifyOrders(orders);
    const confirmedText = fields.get('confirmed impact time');
    const confirmedMs = confirmedText && !/^(?:-|not confirmed)$/i.test(confirmedText)
      ? parseTravcoTimestamp(confirmedText,sourceMs) : null;
    return { index,from,to,player,alliance,travelMs,sendMs,arrivalMs,speed,ts,orders,kind,identityKind,confirmedMs };
  }

  function exactOrderTiming(sendTime,landingTime,landingDate,travel,referenceMs) {
    const rounded = roundedTravelPattern.exec(travel);
    if (!rounded || !rounded.slice(1).some(part => part !== undefined)) throw new Error('Missing travel duration, such as 16 h 31 min.');
    const floorMs = integer(Number(rounded[1] || 0)*86400000+Number(rounded[2] || 0)*3600000+
      Number(rounded[3] || 0)*60000+Number(rounded[4] || 0)*1000,0,366*86400000,'Travel duration');
    const resolution = rounded[4] === undefined ? 60000 : 1000;
    const arrivalMs = parseTravcoTimestamp(`${normalizeClockTime(landingTime)}, ${landingDate}`,referenceMs);
    const sendClock = normalizeClockTime(sendTime);
    const timeOfDay = parseTravel(sendClock);
    const approximateDay = Math.floor((arrivalMs-floorMs)/86400000)*86400000;
    // Travel is truncated to minutes in Attack orders. Recover its seconds from the two exact clock times.
    const candidates = [-86400000,0,86400000].map(delta => approximateDay+delta+timeOfDay).filter(sendMs => {
      const duration = arrivalMs-sendMs;
      return sendMs >= 0 && duration >= floorMs && duration < floorMs+resolution && duration <= 366*86400000;
    });
    if (candidates.length !== 1) throw new Error('Send time and landing time do not match the displayed travel duration.');
    const sendMs = candidates[0];
    return {sendMs,arrivalMs,travelMs:arrivalMs-sendMs};
  }

  function parseOrderRow(lines,from,referenceMs,index) {
    const send = /^at\s+(\d{1,2}:\d{2}:\d{2}(?:\.\d{1,3})?)$/i.exec(lines[0] || '');
    if (!send) throw new Error('Missing exact send time, such as at 13:28:08.');
    if (lines.length < 10) throw new Error('The attack row is incomplete.');
    const villageName = cleanName(lines[1],'target village');
    const point = parseCoordinates(lines[2]);
    const player = cleanName(lines[3],'target player');
    const wavesIndices = lines.flatMap((line,i) => /^(?:\u00d7|x)\s*\d+\s+waves?$/i.test(line) ? [i] : []);
    if (wavesIndices.length !== 1 || wavesIndices[0] < 5) throw new Error('Include one attack type and its wave count.');
    const waveIndex = wavesIndices[0], type = cleanName(lines[waveIndex-1],'attack type');
    const affiliation = lines.slice(4,waveIndex-1).filter(line => line !== '\u00b7');
    if (affiliation.length > 1) throw new Error('The target player or alliance fields are ambiguous.');
    const alliance = cleanName(affiliation[0] || '','target alliance',true);
    const waves = integer(Number(/\d+/.exec(lines[waveIndex])[0]),1,Number.MAX_SAFE_INTEGER,'Wave count');
    const travelIndices = lines.flatMap((line,i) => i > waveIndex && roundedTravelPattern.test(line) && /\d/.test(line) ? [i] : []);
    if (travelIndices.length !== 1) throw new Error('Include one travel duration, such as 16 h 31 min.');
    const travelIndex = travelIndices[0];
    let i = travelIndex+1;
    const speedMatch = /^speed\s+(\d+(?:[.,]\d+)?)$/i.exec(lines[i++] || '');
    if (!speedMatch) throw new Error('Missing troop speed.');
    const speed = Number(speedMatch[1].replace(',','.'));
    if (!(speed > 0) || speed > 1000) throw new Error('Invalid troop speed.');
    if (lines[i] === '\u00b7') i++;
    const tsMatch = /^TS\s+(\d+)$/i.exec(lines[i++] || '');
    if (!tsMatch) throw new Error('Missing Tournament Square level.');
    const ts = integer(Number(tsMatch[1]),0,20,'Tournament Square level');
    const landing = /^(\d{1,2}:\d{2}:\d{2}(?:\.\d{1,3})?)(?:\s+(.+))?$/.exec(lines[i++] || '');
    if (!landing) throw new Error('Missing exact landing time.');
    const landingDate = landing[2] || lines[i++];
    if (!datePattern.test(landingDate || '')) throw new Error('Missing landing date, such as 31.12.');
    const timing = exactOrderTiming(send[1],landing[1],landingDate,lines[travelIndex],referenceMs);
    const notes = lines.slice(i).filter(line => !/^(?:[-\u2013\u2014]\s*)?(?:no note)?$/i.test(line));
    const orders = [type,`${waves} waves`,...lines.slice(waveIndex+1,travelIndex),...notes];
    const to = {...point,label:`${player} / ${villageName}`};
    return {index,from:{...from},to,player,alliance,villageName,...timing,speed,ts,orders,...classifyOrders(orders),confirmedMs:null};
  }

  function parseAttackOrders(text,header,referenceMs) {
    const before = text.slice(0,header.index), headLines = before.split(/[\n\t]+/).map(line => line.trim()).filter(Boolean);
    const headings = headLines.flatMap((line,i) => /^Attack orders(?:\s+\d+)?$/i.test(line) ? [i] : []);
    if (!headings.length) throw new Error('Include the Attack orders heading and source village.');
    const lastHeading = headings.at(-1);
    const countText = /\d+$/.exec(headLines[lastHeading])?.[0] || (/^\d+$/.test(headLines[lastHeading+1] || '') ? headLines[lastHeading+1] : null);
    const footerCount = /^\s*\d+\s*[-\u2013]\s*\d+\s+of\s+(\d+)\s+attacks?\s*$/im.exec(text.slice(header.index+header[0].length));
    const reportedCount = footerCount || countText !== null
      ? integer(Number(footerCount ? footerCount[1] : countText),0,100000,'Reported attack count') : null;
    const pageZone = /^\s*\d{1,2}:\d{2}(?::\d{2})?\s+([A-Z][A-Z0-9:+-]*)\s*$/im.exec(before);
    if (pageZone && !/^(?:GMT|UTC|Z)(?:[+-]0{1,2}(?::00)?)?$/i.test(pageZone[1])) {
      throw new Error('Copy the Attack orders page with its times set to GMT/UTC.');
    }
    const sourceMs = parseTravcoPageClock(before);
    const dateReferenceMs = sourceMs === null && referenceMs !== null
      ? integer(referenceMs,0,253402300799999,'Import date reference') : null;
    const anchor = sourceMs ?? dateReferenceMs;
    const total = name => headLines.find(line => new RegExp('^'+name+' for fakes\\s*:','i').test(line))?.split(':').slice(1).join(':').trim() || '';
    const troops = total('Troops'), catapults = total('Catapults');
    const fakeSummary = [troops ? troops+' troops' : '',catapults ? catapults+' catapults' : ''].filter(Boolean).join(' / ');
    if (fakeSummary.length > 500) throw new Error('The fake-troop summary is too long.');
    let body = text.slice(header.index+header[0].length);
    const footer = /^[ \t]*(?:Rows per page\b|\d+\s*[-\u2013]\s*\d+\s+of\s+\d+\s+attacks?\b|Attack orders\s*\u00b7)/im.exec(body);
    if (footer) body = body.slice(0,footer.index);
    const lines = body.split(/[\n\t]+/).map(line => line.trim()).filter(Boolean).flatMap(line => {
      const combined = /^(-?\d+:[0-5]\d:[0-5]\d)\s+(at\s+.+)$/i.exec(line);
      return combined ? [combined[1],combined[2]] : [line];
    });
    if (!lines.length && reportedCount === 0) return finishPlan([],sourceMs,reportedCount,fakeSummary,{dateReferenceMs,format:'orders'});
    const origins = headLines.flatMap((line,i) => /^Every send\s*:\s*from\b/i.test(line) ? [i] : []);
    if (origins.length !== 1) throw new Error('Include exactly one Every send: from source village.');
    const originIndex = origins[0];
    const originText = [headLines[originIndex].replace(/^Every send\s*:\s*from\s*/i,''),...headLines.slice(originIndex+1)].filter(Boolean).join(' ');
    const origin = /^(.*?)\s*(\([+\-\u2212]?\d+\s*\|\s*[+\-\u2212]?\d+\))$/.exec(originText);
    if (!origin) throw new Error('Include the source village name and coordinates after Every send: from.');
    const from = {...parseCoordinates(origin[2]),label:cleanName(origin[1],'origin village')};
    const starts = lines.flatMap((line,i) => /^at\b/i.test(line) ? [i] : []);
    const countdown = line => /^(?:-?\d+:[0-5]\d:[0-5]\d(?:\.\d{1,3})?|Passed|Send now|Now)$/i.test(line);
    if (!starts.length || starts[0] > 1 || starts[0] === 1 && !countdown(lines[0])) {
      throw new Error('Attack rows must include their at HH:MM:SS send times.');
    }
    if (starts.length > 1000) throw new Error('At most 1,000 attacks can be imported at once.');
    const attacks = starts.map((start,index) => {
      let end = starts[index+1] ?? lines.length;
      if (index+1 < starts.length && countdown(lines[end-1])) end--;
      try { return parseOrderRow(lines.slice(start,end),from,anchor,index); }
      catch (error) { throw new Error(`Attack ${index+1}: ${error.message}`); }
    });
    return finishPlan(attacks,sourceMs,reportedCount,fakeSummary,{dateReferenceMs,format:'orders'});
  }

  function finishPlan(attacks,sourceMs,reportedCount,fakeSummary,extra = {}) {
    attacks.sort((a,b) => a.sendMs-b.sendMs || a.index-b.index);
    const occurrences = new Map();
    for (const attack of attacks) {
      const identity = JSON.stringify([attack.from,attack.to,attack.alliance,attack.travelMs,attack.sendMs,attack.arrivalMs,attack.identityKind,attack.orders]);
      const occurrence = occurrences.get(identity) || 0;
      occurrences.set(identity,occurrence+1);
      attack.key = identity+':'+occurrence;
    }
    const warnings = [];
    if (reportedCount !== null && reportedCount !== attacks.length) {
      warnings.push(`Imported ${attacks.length} attacks, but Travco lists ${reportedCount}. Check pagination and copy the full plan.`);
    }
    const unknown = attacks.filter(attack => attack.kind === 'unknown').length;
    if (unknown) warnings.push(`${unknown} attack type${unknown === 1 ? '' : 's'} could not be classified; shown as Unspecified.`);
    if (attacks.some(attack => attack.confirmedMs !== null && attack.confirmedMs !== attack.arrivalMs)) {
      warnings.push('Some confirmed impact times differ from the plan. Clock links use the listed send time and travel duration.');
    }
    return {attacks,sourceMs,reportedCount,fakeSummary,warnings,...extra};
  }

  function parseTravcoAttacks(input,referenceMs = null) {
    if (typeof input !== 'string' || input.length > INPUT_LIMIT) throw new Error('Paste a text export smaller than 2 MB.');
    const text = input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/[\u00a0\u202f]/g,' ')
      .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\uFEFF]/g,'');
    const newHeader = orderHeader.exec(text);
    if (newHeader) return parseAttackOrders(text,newHeader,referenceMs);
    const heading = /^[ \t]*My attacks(?:\s*\(?(\d+)\)?)?[ \t]*$/im.exec(text);
    if (!heading) throw new Error('Paste the complete Travco My attacks or Attack orders page, including its table and source village.');
    const reportedCount = heading[1] === undefined ? null : integer(Number(heading[1]),0,100000,'Reported attack count');
    const sourceMs = parseTravcoPageClock(text.slice(0,heading.index));
    let body = text.slice(heading.index+heading[0].length);
    const footer = /^[ \t]*results on page[ \t]*:/im.exec(body);
    if (footer) body = body.slice(0,footer.index);
    const fakeSummary = /^[ \t]*Troops needed for fakes\s*:\s*([^\n]*)/im.exec(body)?.[1]?.trim() || '';
    if (fakeSummary.length > 500) throw new Error('The fake-troop summary is too long.');
    const lines = body.split(/[\n\t]+/).map(line => line.trim()).filter(Boolean);
    const starts = lines.flatMap((line,index) => originPattern.test(line) ? [index] : []);
    if (lines.filter(line => /^Target\s*:/i.test(line)).length !== starts.length) {
      throw new Error('Each attack needs one origin village in the form Village name [x/y] and one Target line.');
    }
    if (!starts.length && reportedCount !== 0) throw new Error('No attack rows found. Include origin villages in the form Village name [x/y].');
    if (starts.length > 1000) throw new Error('At most 1,000 attacks can be imported at once.');
    const attacks = starts.map((start,index) => {
      try { return parseRow(lines.slice(start,starts[index+1] ?? lines.length),sourceMs,index); }
      catch (error) { throw new Error(`Attack ${index+1}: ${error.message}`); }
    });
    return finishPlan(attacks,sourceMs,reportedCount,fakeSummary);
  }

  function clockUrl(attack) {
    const payload = { version:1,arrivalMs:attack.arrivalMs,travelMs:attack.travelMs,from:attack.from,to:attack.to };
    return 'travian-clock.html#attack='+encodeURIComponent(JSON.stringify(payload));
  }

  function attackUrl(attack,origin) {
    if (!origin || origin.x !== attack.from.x || origin.y !== attack.from.y) throw new Error('Origin village was not found in the map.');
    integer(origin.did,1,Number.MAX_SAFE_INTEGER,'Origin village ID');
    integer(attack.to.x,-200,200,'Target X'); integer(attack.to.y,-200,200,'Target Y');
    const params = new URLSearchParams({
      newdid:String(origin.did),gid:'16',tt:'2',eventType:'3',
      targetMapId:String((200-attack.to.y)*401+attack.to.x+201),
      x:String(attack.to.x),y:String(attack.to.y)
    });
    if (attack.kind === 'fake') {
      params.set('troop[t1]','19');
      params.set('troop[t8]','1');
    }
    return SERVER+'/build.php?'+params;
  }

  function durationText(ms) {
    const seconds = Math.floor(ms/1000);
    return `${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`+
      (ms%1000 ? '.'+String(ms%1000).padStart(3,'0') : '');
  }

  function countdownDisplay(sendMs,nowMs,marked) {
    if (marked) return {text:'Sent',state:'sent'};
    if (nowMs === null) return {text:'--:--:--',state:'unavailable'};
    const remaining = sendMs-nowMs;
    if (remaining <= 0) return {text:'Passed',state:'passed'};
    return {text:durationText(Math.ceil(remaining/1000)*1000),state:remaining <= 30000 ? 'soon' : 'pending'};
  }

  function takeDueReminders(attacks,sent,announced,previous,now,lead) {
    const due = [];
    for (const attack of attacks) {
      const threshold = attack.sendMs-lead, key = lead+':'+attack.key;
      if (threshold > now || announced.has(key)) continue;
      announced.add(key);
      if (threshold > previous && now < attack.sendMs && !sent.has(attack.key)) due.push(attack);
    }
    return due;
  }

  globalThis.TravianAttack = Object.freeze({ INPUT_LIMIT,parseTravcoAttacks,clockUrl,attackUrl,durationText,countdownDisplay,takeDueReminders });
})();
