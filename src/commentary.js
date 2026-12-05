// Broadcast-style commentary lines from engine events.
function pick(arr, seed) { return arr[Math.abs(seed | 0) % arr.length]; }
export function commentary(e, nm) {
  const s = e.t * 31 + (e.by || '').length * 7 + (e.target || '').length;
  switch (e.type) {
    case 'elim':
      if (!e.by) return { text: `${nm(e.target)} tumbles out of the ring all alone!`, big: true };
      return { text: e.how === 'thrown' ? pick([`${nm(e.by)} sends ${nm(e.target)} flying over the top rope!`, `OVER THE TOP! ${nm(e.by)} launches ${nm(e.target)} into the crowd!`, `${nm(e.target)} is gone — courtesy of ${nm(e.by)}!`], s)
        : pick([`${nm(e.by)} shoves ${nm(e.target)} right through the ropes!`, `${nm(e.target)} gets bulldozed out by ${nm(e.by)}!`], s), big: true, banner: `${nm(e.target)} ELIMINATED` };
    case 'betrayal': return { text: pick([`💔 ${nm(e.by)} BETRAYS ${nm(e.target)}!`, `💔 Oh no! ${nm(e.by)} turns on partner ${nm(e.target)}!`, `💔 The knife comes out — ${nm(e.by)} attacks ally ${nm(e.target)}!`], s), big: true, banner: `${nm(e.by)} BETRAYS ${nm(e.target)}!` };
    case 'alliance': return { text: `🤝 ${nm(e.by)} and ${nm(e.target)} shake on an alliance.`, banner: `ALLIANCE: ${nm(e.target)} + ${nm(e.by)}` };
    case 'break': return { text: `✂️ ${nm(e.by)} calls off the alliance with ${nm(e.target)}.` };
    case 'throw': return { text: pick([`${nm(e.by)} hurls ${nm(e.target)} across the ring!`, `Big throw from ${nm(e.by)} on ${nm(e.target)}!`, `${nm(e.target)} goes airborne thanks to ${nm(e.by)}!`], s) };
    case 'grab': return e.ok ? { text: `${nm(e.by)} locks up ${nm(e.target)}.` } : null;
    case 'doubleteam': return { text: `👥 Double team! ${nm(e.by)} and ${nm(e.with)} gang up on ${nm(e.target)}.` };
    case 'hypepop': return { text: `🔥 THE CROWD ERUPTS! +3 points for everyone still standing (${e.alive.length}).`, big: true, banner: '🔥 HYPE POP! +3 TO EVERYONE STANDING' };
    case 'ropesave': return { text: `🪢 ${nm(e.by)} holds the rope and saves ${nm(e.target)}!`, banner: `ROPE SAVE BY ${nm(e.by)}` };
    case 'escape': return { text: `${nm(e.by)} wriggles free from ${nm(e.target)}.` };
    case 'taunt': return (s % 3 === 0) ? { text: `${nm(e.by)} plays to the crowd. 📣` } : null;
    case 'dq': return { text: `🚫 ${nm(e.target)} is disqualified (${e.text || 'strategy froze'}).`, big: true };
    case 'end': return { text: `🏆 ${nm(e.winner)} wins the match!`, big: true, banner: `🏆 ${nm(e.winner)} WINS` };
    default: return null;
  }
}
export function signalBubble(s) {
  const t = s.text || '';
  switch (s.type) {
    case 'offer': return '🤝 ' + (t || 'Alliance?');
    case 'accept': return '✅ ' + (t || 'Deal!');
    case 'decline': return '✋ ' + (t || 'No thanks.');
    case 'break': return '✂️ ' + (t || "We're done.");
    default: return t;
  }
}
