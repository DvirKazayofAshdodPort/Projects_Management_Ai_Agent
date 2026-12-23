// המיקרופון והרמקול של שיחה אחת. המיקרופון פתוח רק בתוך listen.
const TICK_MS = 50;
const START_MS = 150; // רעש קצר יותר אינו דיבור
const SILENCE_MS = 1100; // שקט שמסמן שהמשפט נגמר
const MAX_SPEECH_MS = 28_000;
const RESTART_MS = 8_000; // כל עוד שקט, ההקלטה מתחילה מחדש ולא מצטברת
const IDLE_MS = 120_000;
const MIN_LEVEL = 0.012;

const MIC_ERRORS = {
  NotAllowedError: 'אין גישה למיקרופון. אפשר לאשר אותה בהגדרות הדפדפן, או לכתוב את השאלה',
  NotFoundError: 'לא נמצא מיקרופון. אפשר לכתוב את השאלה',
};

// חייב להיקרא מתוך לחיצה, אחרת הדפדפן חוסם את הקול.
export async function openVoice() {
  const context = new AudioContext();
  context.resume();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    context.close();
    throw Object.assign(new Error(MIC_ERRORS[error.name] ?? 'המיקרופון לא זמין. אפשר לכתוב את השאלה'), { code: 'NO_MICROPHONE' });
  }
  const [track] = stream.getAudioTracks();
  track.enabled = false;
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));

  let stopListening = null; // (reason) => void
  let stopPlaying = null;
  let floor = MIN_LEVEL / 3; // רמת הרעש בחדר, נלמדת תוך כדי

  function record() {
    const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 });
    const chunks = [];
    recorder.ondataavailable = ({ data }) => chunks.push(data);
    recorder.start();
    return {
      startedAt: performance.now(),
      stop: () => new Promise((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type }));
        recorder.stop();
      }),
    };
  }

  return {
    // מחזיר { audio } כשהמשפט נגמר, או { reason } כשההאזנה נעצרה: 'stopped' או 'idle'.
    listen({ onSpeech, onLevel }) {
      track.enabled = true;
      return new Promise((resolve) => {
        const begin = performance.now();
        let recording = record();
        let loud = 0;
        let speechAt = null;
        let lastLoudAt = 0;

        const finish = async (reason) => {
          clearInterval(timer);
          stopListening = null;
          onLevel(0);
          const audio = await recording.stop();
          track.enabled = false;
          resolve(reason ? { reason } : { audio });
        };
        const tick = () => {
          const time = performance.now();
          analyser.getFloatTimeDomainData(samples);
          const level = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
          onLevel(Math.min(1, level * 8));
          const isLoud = level > Math.max(MIN_LEVEL, floor * 3);
          if (isLoud) lastLoudAt = time;
          if (speechAt === null) {
            if (!isLoud) floor = floor * 0.95 + level * 0.05;
            loud = isLoud ? loud + TICK_MS : 0;
            if (loud >= START_MS) {
              speechAt = time;
              onSpeech();
            } else if (time - begin > IDLE_MS) finish('idle');
            else if (!isLoud && time - recording.startedAt > RESTART_MS) {
              recording.stop();
              recording = record();
            }
          } else if (time - lastLoudAt > SILENCE_MS || time - speechAt > MAX_SPEECH_MS) finish();
        };
        const timer = setInterval(tick, TICK_MS);
        // 'send' שולח את מה שנאמר עד עכשיו.
        stopListening = (reason) => finish(reason === 'send' && speechAt !== null ? undefined : 'stopped');
      });
    },
    stopListening: (reason) => stopListening?.(reason),

    // מנגן PCM של 16 ביט תוך כדי ההורדה. מסתיים בסוף הקול או ב-stopPlaying.
    async play(res, { onStart }) {
      const rate = Number(res.headers.get('X-Sample-Rate'));
      const reader = res.body.getReader();
      const sources = new Set();
      let stopped = false;
      let wake = () => {};
      stopPlaying = () => {
        stopped = true;
        reader.cancel().catch(() => {});
        for (const source of sources) source.stop();
        wake();
      };
      let rest = new Uint8Array(0);
      let endsAt = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done || stopped) break;
          const bytes = new Uint8Array(rest.length + value.length);
          bytes.set(rest);
          bytes.set(value, rest.length);
          const count = bytes.length >> 1; // חלק יכול להיחתך באמצע דגימה
          rest = bytes.slice(count * 2);
          if (!count) continue;
          const view = new DataView(bytes.buffer);
          const buffer = context.createBuffer(1, count, rate);
          const channel = buffer.getChannelData(0);
          for (let i = 0; i < count; i++) channel[i] = view.getInt16(i * 2, true) / 32768;
          const source = context.createBufferSource();
          source.buffer = buffer;
          source.connect(context.destination);
          source.onended = () => { sources.delete(source); wake(); };
          sources.add(source);
          if (!endsAt) onStart();
          // מרווח קטן, כדי שעיכוב ברשת לא יקטע את הדיבור.
          endsAt = Math.max(endsAt, context.currentTime + 0.12);
          source.start(endsAt);
          endsAt += buffer.duration;
        }
        while (!stopped && sources.size) await new Promise((resolve) => { wake = resolve; });
      } finally {
        stopPlaying = null;
      }
    },
    stopPlaying: () => stopPlaying?.(),

    close() {
      stopListening?.('stopped');
      stopPlaying?.();
      track.stop();
      context.close();
    },
  };
}
