'use strict';
(() => {
  const { SERVER, integer, parseCoordinates, parseTravcoPageClock, parseTravcoTimestamp } = globalThis.TravianDefence;
  const INPUT_LIMIT = 2 * 1024 * 1024;
  const fieldPattern = /^(Target|Alliance|Village|Travel duration|Speed|TS|Impact time|Send time|Confirmed impact time)\s*:\s*(.*)$/i;
  const originPattern = /^(.*?)\s*\[\s*([+\-\u2212]?\d+)\s*[/|]\s*([+\-\u2212]?\d+)\s*\]$/;
  const datePattern = /^\d{1,2}\.\d{1,2}\.(?:\d{4}\.?)?\s*(?:UTC|Z)?$/i;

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
    if (orders.length > 30 || orders.some(line => line.length > 500)) throw new Error('Attack instructions are too long.');
    const type = orders[0] || '';
    const fake = /\bFAKE\b/i.test(type), real = /\bREAL\b/i.test(type);
    if (fake && real) throw new Error('Attack info contains both FAKE and REAL.');
    const kind = fake ? 'fake' : real || /^CONQUEST$/i.test(type) ? 'real' : 'unknown';
    // Preserve stored Sent keys when recognizing a previously unclassified attack type.
    const previousType = orders.find(line => /\b(?:FAKE|REAL)\b/i.test(line)) || type;
    const identityKind = /\bFAKE\b/i.test(previousType) ? 'fake' : /\bREAL\b/i.test(previousType) ? 'real' : 'unknown';
    const confirmedText = fields.get('confirmed impact time');
    const confirmedMs = confirmedText && !/^(?:-|not confirmed)$/i.test(confirmedText)
      ? parseTravcoTimestamp(confirmedText,sourceMs) : null;
    return { index,from,to,player,alliance,travelMs,sendMs,arrivalMs,speed,ts,orders,kind,identityKind,confirmedMs };
  }

  function parseTravcoAttacks(input) {
    if (typeof input !== 'string' || input.length > INPUT_LIMIT) throw new Error('Paste a text export smaller than 2 MB.');
    const text = input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').replace(/[\u00a0\u202f]/g,' ')
      .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\uFEFF]/g,'');
    const heading = /^[ \t]*My attacks(?:\s*\(?(\d+)\)?)?[ \t]*$/im.exec(text);
    if (!heading) throw new Error('Paste the complete Travco My attacks page, including its table and top date.');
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
    }).sort((a,b) => a.sendMs-b.sendMs || a.index-b.index);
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
    return { attacks,sourceMs,reportedCount,fakeSummary,warnings };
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
