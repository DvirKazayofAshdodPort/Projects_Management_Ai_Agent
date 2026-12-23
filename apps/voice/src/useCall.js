import { useCallback, useEffect, useRef, useState } from 'react';
import { removeCodes } from '../../../server/codes.js';
import { request } from './api.js';
import { openVoice } from './voice.js';

// אחרי שגיאות אלה אין טעם להמשיך להאזין.
const FATAL = ['CONVERSATION_ENDED', 'CONVERSATION_FULL', 'BUDGET_REACHED', 'TOO_MANY_REQUESTS', 'AGENT_FULL', 'OFFLINE', 'NO_MICROPHONE'];

// phase: idle, connecting, listening, hearing, thinking, speaking, paused
export function useCall() {
  const [phase, setPhase] = useState('idle');
  const [inCall, setInCall] = useState(false);
  const [lines, setLines] = useState([]);
  const [notice, setNotice] = useState(null);
  const [verifiedUntil, setVerifiedUntil] = useState(null);
  const [level, setLevel] = useState(0);
  const token = useRef(null); // חי רק בזיכרון של הדף
  const opening = useRef(null);
  const call = useRef(null); // השיחה הקולית הפעילה: { voice, typed, paused, resume, over }
  const nextId = useRef(0);

  const add = useCallback((who, text, links = []) =>
    setLines((prev) => [...prev, { id: nextId.current++, who, text, links }]), []);

  const forget = useCallback((keepalive = false) => {
    if (token.current) request('/conversations', { method: 'DELETE', token: token.current, keepalive }).catch(() => {});
    token.current = null;
    setVerifiedUntil(null);
  }, []);

  const conversation = useCallback(async () => {
    if (token.current) return token.current;
    opening.current ??= request('/conversations').then((res) => res.json()).finally(() => { opening.current = null; });
    token.current = (await opening.current).token;
    return token.current;
  }, []);

  const report = useCallback((error) => {
    setNotice({ kind: 'error', text: error.message });
    if (error.code === 'CONVERSATION_ENDED' || error.code === 'CONVERSATION_FULL') forget();
  }, [forget]);

  const hangUp = useCallback(() => {
    const current = call.current;
    call.current = null;
    if (current) {
      current.over = true;
      current.resume?.();
      current.voice?.close();
    }
    setInCall(false);
    setPhase('idle');
    setLevel(0);
  }, []);

  // שולח שאלה ומציג את התשובה.
  const ask = useCallback(async (text) => {
    add('user', removeCodes(text));
    setPhase('thinking');
    const reply = await (await request('/messages', { token: await conversation(), json: { text } })).json();
    return () => add('agent', reply.text, reply.links);
  }, [add, conversation]);

  const start = useCallback(async () => {
    if (call.current) return;
    const current = { voice: null, typed: null, paused: false, resume: null, over: false };
    call.current = current;
    setNotice(null);
    setInCall(true);
    setPhase('connecting');
    try {
      const [voice] = await Promise.all([
        openVoice().then((opened) => {
          current.voice = opened;
          if (current.over) opened.close();
          return opened;
        }),
        conversation(),
      ]);
      while (!current.over) {
        try {
          if (current.paused) {
            setPhase('paused');
            await new Promise((resolve) => { current.resume = resolve; });
            current.resume = null;
            continue;
          }
          let text = current.typed;
          current.typed = null;
          if (!text) {
            setPhase('listening');
            const { audio, reason } = await voice.listen({ onSpeech: () => setPhase('hearing'), onLevel: setLevel });
            if (current.over) break;
            if (reason === 'idle') {
              setNotice({ kind: 'info', text: 'השיחה נסגרה כי לא נשמע דיבור במשך שתי דקות.' });
              break;
            }
            if (!audio) continue;
            setPhase('thinking');
            const res = await request('/transcriptions', { token: await conversation(), audio });
            text = (await res.json()).text;
            if (current.over) break;
            if (!text) {
              setNotice({ kind: 'info', text: 'לא הצלחתי לשמוע. אפשר לומר שוב.' });
              continue;
            }
          }
          setNotice(null);
          const show = await ask(text);
          if (current.over) break;
          show();
          const res = await request('/speech', { token: await conversation() });
          if (!current.over) await voice.play(res, { onStart: () => setPhase('speaking') });
        } catch (error) {
          if (current.over) break;
          report(error);
          if (FATAL.includes(error.code)) break;
        }
      }
    } catch (error) {
      if (!current.over) report(error);
    }
    if (call.current === current) hangUp();
  }, [ask, conversation, hangUp, report]);

  const send = useCallback(async (text) => {
    const current = call.current;
    if (current) {
      current.typed = text;
      current.voice?.stopListening();
      current.voice?.stopPlaying();
      return;
    }
    setNotice(null);
    try {
      (await ask(text))();
    } catch (error) {
      report(error);
    }
    if (!call.current) setPhase('idle');
  }, [ask, report]);

  const verify = useCallback(async (phone, code) => {
    const open = await conversation();
    try {
      const { expiresAt } = await (await request('/verify', { token: open, json: { phone, code } })).json();
      setVerifiedUntil(Date.parse(expiresAt));
    } catch (error) {
      if (error.code === 'CONVERSATION_ENDED') forget();
      throw error;
    }
  }, [conversation, forget]);

  // בזמן הקלדת הקוד המיקרופון סגור.
  const pause = useCallback((paused) => {
    const current = call.current;
    if (!current) return;
    current.paused = paused;
    if (paused) current.voice?.stopListening();
    else current.resume?.();
  }, []);

  const reset = useCallback(() => {
    hangUp();
    forget();
    setLines([]);
    setNotice(null);
  }, [forget, hangUp]);
  const end = useCallback(() => { hangUp(); forget(); }, [forget, hangUp]);

  useEffect(() => {
    if (!verifiedUntil) return undefined;
    const timer = setTimeout(() => setVerifiedUntil(null), Math.max(0, verifiedUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [verifiedUntil]);

  useEffect(() => {
    const leave = () => { hangUp(); forget(true); };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); };
  }, [forget, hangUp]);

  return {
    phase, inCall, lines, notice, verifiedUntil, level,
    start: () => { if (!token.current) setLines([]); start(); },
    end, send, verify, pause, reset,
    stopSpeaking: () => call.current?.voice?.stopPlaying(),
    sendNow: () => call.current?.voice?.stopListening('send'),
  };
}
