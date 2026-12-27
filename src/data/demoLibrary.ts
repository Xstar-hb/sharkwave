import { classifyColorBucket } from '../lib/colorPalette';
import type { AlbumCard, Track } from '../types/music';
import { createCoverSvgDataUri, type CoverArtworkOptions } from './demoArtwork';

const SAMPLE_RATE = 4000;
export const DEMO_TRACK_DURATION_SEC = 6.8;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Generates a compact, royalty-free RIFF PCM WAV data URI with a soft ambient pad chord
 * and smooth fade-in / fade-out envelopes for instant offline playback.
 */
export function createToneWavDataUri(
  freqs: number[],
  durationSec = DEMO_TRACK_DURATION_SEC,
): string {
  const safeFreqs =
    freqs.length > 0 ? freqs.filter((f) => Number.isFinite(f) && f > 20) : [220, 277.18, 329.63];
  const activeFreqs = safeFreqs.length > 0 ? safeFreqs : [220, 277.18, 329.63];
  const safeDuration = Number.isFinite(durationSec)
    ? Math.max(0.2, Math.min(durationSec, 15))
    : DEMO_TRACK_DURATION_SEC;
  const numSamples = Math.max(1, Math.floor(SAMPLE_RATE * safeDuration));
  const dataSize = numSamples;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  const fadeIn = Math.max(1, Math.floor(SAMPLE_RATE * Math.min(0.45, safeDuration * 0.25)));
  const fadeOut = Math.max(1, Math.floor(SAMPLE_RATE * Math.min(0.75, safeDuration * 0.35)));
  const gain = 0.26 / activeFreqs.length;

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    const attack = i < fadeIn ? i / fadeIn : 1;
    const release = i > numSamples - fadeOut ? (numSamples - i) / fadeOut : 1;
    const env = Math.sin((Math.min(attack, release) * Math.PI) / 2);
    const shimmer = 0.92 + 0.08 * Math.sin(2 * Math.PI * 0.45 * t);

    let sample = 0;
    for (let f = 0; f < activeFreqs.length; f += 1) {
      const freq = activeFreqs[f];
      const phase = 2 * Math.PI * freq * t + f * 0.35;
      sample += Math.sin(phase) * 0.8 + Math.sin(phase * 2) * 0.14;
    }

    const clamped = Math.max(-1, Math.min(1, sample * gain * env * shimmer));
    view.setUint8(44 + i, Math.max(0, Math.min(255, Math.round(128 + clamped * 127))));
  }

  return `data:audio/wav;base64,${bytesToBase64(new Uint8Array(buffer))}`;
}

type LyricPair = [string, string, string];

function buildLrc(title: string, artist: string, pairs: LyricPair[]): string {
  const header = [`[ti:${title}]`, `[ar:${artist}]`, '[by:SharkWave Studio]'];
  const body = pairs.map(([stamp, zh, en]) => `[${stamp}]${zh}\n[${stamp}]${en}`);
  return [...header, ...body].join('\n');
}

interface DemoTrackSeed {
  id: string;
  title: string;
  duration: number;
  freqs: number[];
  lyrics: LyricPair[];
}

interface DemoAlbumSeed {
  id: string;
  title: string;
  subtitle: string;
  artist: string;
  dominantColor: string;
  secondaryColor: string;
  accentColor: string;
  motif: CoverArtworkOptions['motif'];
  tracks: DemoTrackSeed[];
}

function createDemoAlbum(seed: DemoAlbumSeed): AlbumCard {
  const artwork = createCoverSvgDataUri({
    id: seed.id,
    primary: seed.dominantColor,
    secondary: seed.secondaryColor,
    accent: seed.accentColor,
    label: seed.title,
    sublabel: seed.subtitle,
    motif: seed.motif,
  });

  const tracks: Track[] = seed.tracks.map((track) => ({
    id: track.id,
    title: track.title,
    artist: seed.artist,
    album: seed.title,
    artwork,
    duration: track.duration,
    platform: 'demo',
    quality: 'high',
    dominantColor: seed.dominantColor,
    url: createToneWavDataUri(track.freqs, track.duration),
    rawLrc: buildLrc(track.title, seed.artist, track.lyrics),
  }));

  return {
    id: seed.id,
    title: seed.title,
    subtitle: seed.subtitle,
    artwork,
    dominantColor: seed.dominantColor,
    colorBucket: classifyColorBucket(seed.dominantColor),
    platform: 'demo',
    kind: 'album',
    tracks,
  };
}

const DEMO_SEEDS: DemoAlbumSeed[] = [
  {
    id: 'demo-amber-dusk',
    title: '琥珀黄昏',
    subtitle: 'AMBER DUSK · LINN',
    artist: 'Linn & Trio',
    dominantColor: '#D97706',
    secondaryColor: '#3B1F0A',
    accentColor: '#FDE68A',
    motif: 'sun',
    tracks: [
      { id: 'ad-1', title: '落日针尖', duration: DEMO_TRACK_DURATION_SEC, freqs: [220, 261.63, 329.63, 392], lyrics: [['00:00.00', '晚风拂过温暖的琥珀唱片', 'Evening breeze brushes the amber disc'], ['00:02.20', '窗外的余光慢慢停在桌面', 'Last daylight lingers gently across the desk'], ['00:05.00', '唱针轻落，时间放慢了节拍', 'The needle drops and slows the pulse of time']] },
      { id: 'ad-2', title: '旧玻璃杯', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 246.94, 293.66, 392], lyrics: [['00:00.00', '冰块碰响微弱的金属回音', 'Ice chimes softly against warm glass'], ['00:02.50', '我们把未说的话留给黑夜', 'We leave unspoken words to quiet night'], ['00:05.50', '灯光折射出一整片金黄', 'Reflected light turns silence into gold']] },
      { id: 'ad-3', title: '长廊余温', duration: DEMO_TRACK_DURATION_SEC, freqs: [174.61, 220, 261.63, 329.63], lyrics: [['00:00.00', '走廊尽头传来缓慢的钢琴', 'A slow piano floats down the corridor'], ['00:02.40', '每一步都像踩在柔软的影子里', 'Every step lands inside a velvet shadow']] },
    ],
  },
  {
    id: 'demo-velvet-meridian',
    title: '丝绒子午线',
    subtitle: 'VELVET MERIDIAN',
    artist: 'Sora Sato',
    dominantColor: '#C8324B',
    secondaryColor: '#2B0914',
    accentColor: '#FDA4AF',
    motif: 'rings',
    tracks: [
      { id: 'vm-1', title: '绯红航道', duration: DEMO_TRACK_DURATION_SEC, freqs: [246.94, 293.66, 369.99, 440], lyrics: [['00:00.00', '指针划过零点的红色轨道', 'The dial sweeps past the crimson meridian'], ['00:02.30', '心跳与低音在空气里共振', 'Heartbeat and bassline resonate in air'], ['00:05.00', '城市沉入一层薄薄的雾', 'The city settles under a veil of haze']] },
      { id: 'vm-2', title: '微醺慢板', duration: DEMO_TRACK_DURATION_SEC, freqs: [220, 261.63, 329.63], lyrics: [['00:00.00', '酒红帷幕轻摇着无声的梦', 'Velvet curtains sway around a quiet dream'], ['00:02.60', '此刻只需听见呼吸与旋律', 'Only breath and melody remain right now']] },
    ],
  },
  {
    id: 'demo-moss-glass',
    title: '苔光玻璃',
    subtitle: 'MOSS & GLASS',
    artist: 'Mori Ensemble',
    dominantColor: '#16A36E',
    secondaryColor: '#07241B',
    accentColor: '#6EE7B7',
    motif: 'waves',
    tracks: [
      { id: 'mg-1', title: '林间雾雨', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 246.94, 329.63, 392], lyrics: [['00:00.00', '细雨敲打透明温室的屋檐', 'Fine rain taps along the glasshouse eaves'], ['00:02.20', '青苔在木桌上舒展着呼吸', 'Moss breathes quietly across the timber'], ['00:05.20', '清新的风绕过每一道弦音', 'Cool wind weaves through every open chord']] },
      { id: 'mg-2', title: '晨露折光', duration: DEMO_TRACK_DURATION_SEC, freqs: [261.63, 329.63, 392, 493.88], lyrics: [['00:00.00', '清晨第一束光照透叶片脉络', 'First morning light threads through the leaf'], ['00:02.50', '世界在露珠里缓慢苏醒', 'The world wakes softly inside a dewdrop']] },
    ],
  },
  {
    id: 'demo-deep-pelagic',
    title: '深海回响',
    subtitle: 'DEEP PELAGIC',
    artist: 'Kaito N.',
    dominantColor: '#0E78A8',
    secondaryColor: '#041826',
    accentColor: '#7DD3FC',
    motif: 'horizon',
    tracks: [
      { id: 'dp-1', title: '潮汐灯塔', duration: DEMO_TRACK_DURATION_SEC, freqs: [164.81, 220, 246.94, 329.63], lyrics: [['00:00.00', '远方灯塔切开深蓝的夜浪', 'A distant beacon parts the cobalt tide'], ['00:02.30', '声纳般柔和的鼓点在海底回荡', 'Sonar-soft pulses echo on the ocean floor'], ['00:05.10', '漂浮的心终于找到安静频率', 'A drifting heart finds its calmest frequency']] },
      { id: 'dp-2', title: '失重海面', duration: DEMO_TRACK_DURATION_SEC, freqs: [146.83, 220, 261.63, 329.63], lyrics: [['00:00.00', '抬头看见碎银般的星群倒影', 'Starlight scatters silver on the surface'], ['00:02.70', '海风把所有嘈杂都吹散', 'Sea wind dissolves the noise beyond reach']] },
      { id: 'dp-3', title: '微光暗流', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 261.63, 329.63], lyrics: [['00:00.00', '深处仍有一盏蓝色的微光', 'Deep below a quiet blue lantern glows'], ['00:02.40', '陪我穿过漫长而温柔的夜', 'Guiding me gently through the endless night']] },
    ],
  },
  {
    id: 'demo-ultraviolet-drift',
    title: '紫夜漫游',
    subtitle: 'ULTRAVIOLET DRIFT',
    artist: 'Nora V.',
    dominantColor: '#7C3AED',
    secondaryColor: '#16082E',
    accentColor: '#DDD6FE',
    motif: 'prism',
    tracks: [
      { id: 'uv-1', title: '棱镜街角', duration: DEMO_TRACK_DURATION_SEC, freqs: [233.08, 293.66, 349.23, 440], lyrics: [['00:00.00', '紫罗兰光束穿过雨后的橱窗', 'Violet beams cut across the rain-lit glass'], ['00:02.10', '合成器把夜色拉成柔软弧线', 'Synths bend the skyline into a soft arc'], ['00:04.90', '我们沿着星轨缓慢滑行', 'We glide unhurried down the starry lane']] },
      { id: 'uv-2', title: '失焦霓虹', duration: DEMO_TRACK_DURATION_SEC, freqs: [207.65, 261.63, 311.13, 392], lyrics: [['00:00.00', '霓虹在镜片上化作彩色光晕', 'Neon melts to halos on the lens'], ['00:02.50', '这一刻不必追问终点在哪', 'No need to ask where the midnight leads']] },
    ],
  },
  {
    id: 'demo-monolith-4',
    title: '极夜独白',
    subtitle: 'MONOLITH NO. 4',
    artist: 'H. Takahashi',
    dominantColor: '#2E3138',
    secondaryColor: '#0A0B0E',
    accentColor: '#94A3B8',
    motif: 'eclipse',
    tracks: [
      { id: 'mn-1', title: '银灰轮廓', duration: DEMO_TRACK_DURATION_SEC, freqs: [130.81, 196, 246.94, 293.66], lyrics: [['00:00.00', '极夜里的轮廓像雕刻般安静', 'Silhouettes stand sculpted in polar night'], ['00:02.40', '每一次停顿都有回声的重量', 'Every pause carries the weight of echo'], ['00:05.20', '空白之中藏着最纯粹的旋律', 'Purest melody hides inside the empty space']] },
      { id: 'mn-2', title: '静默胶片', duration: DEMO_TRACK_DURATION_SEC, freqs: [146.83, 220, 261.63], lyrics: [['00:00.00', '颗粒感的光影缓缓转动', 'Grainy film reels turn without a rush'], ['00:02.60', '留一束微光给深夜的耳朵', 'Save one soft beam for late-night listening']] },
    ],
  },
  {
    id: 'demo-copper-tape',
    title: '铜色磁带',
    subtitle: 'COPPER TAPE VOL.2',
    artist: 'Taro & Friends',
    dominantColor: '#C26D2D',
    secondaryColor: '#2B160B',
    accentColor: '#FDBA74',
    motif: 'bars',
    tracks: [
      { id: 'ct-1', title: '磁头轻响', duration: DEMO_TRACK_DURATION_SEC, freqs: [220, 277.18, 329.63, 415.3], lyrics: [['00:00.00', '按下播放键听见轻微的沙沙声', 'Press play and hear the warm tape hiss'], ['00:02.30', '铜色卷轴带回九月的街风', 'Copper reels unwind September breeze'], ['00:05.00', '旧旋律在新的房间再次亮起', 'Old chords glow bright in a brand-new room']] },
      { id: 'ct-2', title: '倒带晴天', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 246.94, 329.63], lyrics: [['00:00.00', '如果能把午后阳光再倒带一遍', 'If we could rewind that afternoon sun'], ['00:02.60', '我会把副歌留在风里多一秒', 'I would hold the chorus in the wind longer']] },
    ],
  },
  {
    id: 'demo-arctic-horizon',
    title: '冰蓝地平线',
    subtitle: 'ARCTIC HORIZON',
    artist: 'Clara Lind',
    dominantColor: '#2563EB',
    secondaryColor: '#0A1633',
    accentColor: '#93C5FD',
    motif: 'arc',
    tracks: [
      { id: 'ah-1', title: '高空折影', duration: DEMO_TRACK_DURATION_SEC, freqs: [174.61, 220, 261.63, 392], lyrics: [['00:00.00', '冰蓝的天际线被云层轻轻描边', 'Cloud rims trace the cobalt horizon line'], ['00:02.20', '清澈的音符在空旷处依次落定', 'Clear notes settle across the open sky'], ['00:04.90', '抬头时整个世界都安静下来', 'Looking up, the entire world turns still']] },
      { id: 'ah-2', title: '极光信笺', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 261.63, 329.63, 392], lyrics: [['00:00.00', '把未寄出的思念折进微风里', 'Fold unsent thoughts into the silver wind'], ['00:02.50', '等下一阵旋律替我缓缓读出', 'Let the next melody read them aloud']] },
    ],
  },
  {
    id: 'demo-scarlet-vinyl',
    title: '落霞电台',
    subtitle: 'SCARLET FM · 1989',
    artist: 'Yuki & Echo',
    dominantColor: '#E11D48',
    secondaryColor: '#310913',
    accentColor: '#FECDD3',
    motif: 'sun',
    tracks: [
      { id: 'sv-1', title: '晚霞频率', duration: DEMO_TRACK_DURATION_SEC, freqs: [220, 277.18, 329.63, 440], lyrics: [['00:00.00', '红橙色晚霞漫过半边天台', 'Scarlet sunset spills across the rooftop'], ['00:02.40', '收音机里刚好响起熟悉的前奏', 'The radio finds our familiar intro'], ['00:05.00', '风声与吉他轻轻合拍', 'Wind and guitar fall softly in step']] },
      { id: 'sv-2', title: '天台倒影', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 246.94, 329.63], lyrics: [['00:00.00', '绯红云层落在玻璃栏杆上', 'Crimson clouds rest on the glass rail'], ['00:02.60', '夜幕来临前再听一遍副歌', 'Play the chorus once more before dusk']] },
    ],
  },
  {
    id: 'demo-jade-courtyard',
    title: '松林回声',
    subtitle: 'JADE COURTYARD',
    artist: 'Lin Chen',
    dominantColor: '#059669',
    secondaryColor: '#04231A',
    accentColor: '#A7F3D0',
    motif: 'waves',
    tracks: [
      { id: 'jc-1', title: '雨后松针', duration: DEMO_TRACK_DURATION_SEC, freqs: [196, 246.94, 293.66, 392], lyrics: [['00:00.00', '松林深处传来清脆的雨滴声', 'Crisp rain drops through the pine canopy'], ['00:02.60', '翠绿的光影在窗纱上慢慢晃动', 'Jade shadows sway across the window gauze']] },
      { id: 'jc-2', title: '青石长阶', duration: DEMO_TRACK_DURATION_SEC, freqs: [174.61, 220, 293.66], lyrics: [['00:00.00', '湿润的青石阶留住傍晚的凉意', 'Damp stone steps keep the evening cool'], ['00:02.50', '远处铃声顺着山谷轻轻回荡', 'A distant bell echoes softly down the valley']] },
    ],
  },
  {
    id: 'demo-midnight-orchid',
    title: '午夜兰调',
    subtitle: 'MIDNIGHT ORCHID',
    artist: 'Vespera',
    dominantColor: '#9333EA',
    secondaryColor: '#1E0938',
    accentColor: '#E9D5FF',
    motif: 'prism',
    tracks: [
      { id: 'mo-1', title: '星尘慢舞', duration: DEMO_TRACK_DURATION_SEC, freqs: [233.08, 293.66, 349.23, 466.16], lyrics: [['00:00.00', '午夜的蓝紫雾气拂过钢琴键', 'Midnight violet haze drifts over the keys'], ['00:02.50', '每一颗星尘都落进节奏里', 'Every mote of stardust lands in rhythm']] },
      { id: 'mo-2', title: '紫晶折射', duration: DEMO_TRACK_DURATION_SEC, freqs: [207.65, 261.63, 329.63], lyrics: [['00:00.00', '灯影在紫色玻璃里缓缓旋转', 'Lights slowly orbit inside violet glass'], ['00:02.40', '留一段温柔旋律陪着夜色呼吸', 'Let a gentle melody breathe with the night']] },
    ],
  },
  {
    id: 'demo-obsidian-coast',
    title: '黑曜海岸',
    subtitle: 'OBSIDIAN COAST',
    artist: 'A. Renard',
    dominantColor: '#475569',
    secondaryColor: '#0B0F17',
    accentColor: '#CBD5E1',
    motif: 'eclipse',
    tracks: [
      { id: 'oc-1', title: '潮岸微音', duration: DEMO_TRACK_DURATION_SEC, freqs: [146.83, 220, 261.63, 329.63], lyrics: [['00:00.00', '黑曜石般的浪花拍打寂静海岸', 'Obsidian waves fold on a silent shore'], ['00:02.60', '低沉贝斯把夜晚托得格外安稳', 'Warm bass holds the midnight steady']] },
      { id: 'oc-2', title: '银灰礁石', duration: DEMO_TRACK_DURATION_SEC, freqs: [130.81, 196, 261.63], lyrics: [['00:00.00', '银灰雾霭漫过静止的防波堤', 'Silver mist drifts over the quiet pier'], ['00:02.50', '只剩海潮与黑胶转速同频', 'Only the tide matches the vinyl spin']] },
    ],
  },
];

export const DEMO_ALBUMS: AlbumCard[] = DEMO_SEEDS.map(createDemoAlbum);
