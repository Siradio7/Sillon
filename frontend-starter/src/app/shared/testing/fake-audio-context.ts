/*
 * Fausse implémentation de la Web Audio API destinée aux tests Vitest.
 * jsdom ne fournit pas d'AudioContext : ce fichier permet de tester les services
 * audio (graphe de nœuds, paramètres, connexions) sans navigateur réel.
 * Il n'utilise volontairement aucune API de vitest afin de rester réutilisable.
 */

export class FakeAudioParam {
  value: number;
  readonly defaultValue: number;
  calls: { method: string; args: unknown[] }[] = [];

  constructor(defaultValue = 0) {
    this.value = defaultValue;
    this.defaultValue = defaultValue;
  }

  private record(method: string, args: unknown[]): this {
    this.calls.push({ method, args });
    return this;
  }

  setValueAtTime(v: number, t: number): this {
    this.value = v;
    return this.record('setValueAtTime', [v, t]);
  }

  linearRampToValueAtTime(v: number, t: number): this {
    this.value = v;
    return this.record('linearRampToValueAtTime', [v, t]);
  }

  exponentialRampToValueAtTime(v: number, t: number): this {
    this.value = v;
    return this.record('exponentialRampToValueAtTime', [v, t]);
  }

  setTargetAtTime(v: number, t: number, c: number): this {
    this.value = v;
    return this.record('setTargetAtTime', [v, t, c]);
  }

  setValueCurveAtTime(values: ArrayLike<number>, t: number, duration: number): this {
    if (values.length > 0) this.value = values[values.length - 1];
    return this.record('setValueCurveAtTime', [values, t, duration]);
  }

  cancelScheduledValues(t: number): this {
    return this.record('cancelScheduledValues', [t]);
  }
}

export class FakeAudioNode {
  connections: (FakeAudioNode | FakeAudioParam)[] = [];
  numberOfInputs = 1;
  numberOfOutputs = 1;

  constructor(public context: FakeAudioContext) {}

  connect<T extends FakeAudioNode | FakeAudioParam>(dest: T): T {
    this.connections.push(dest);
    return dest;
  }

  disconnect(dest?: FakeAudioNode | FakeAudioParam): void {
    if (dest === undefined) {
      this.connections = [];
    } else {
      this.connections = this.connections.filter((c) => c !== dest);
    }
  }
}

export class FakeGainNode extends FakeAudioNode {
  gain = new FakeAudioParam(1);
}

export class FakeBiquadFilterNode extends FakeAudioNode {
  type: string = 'lowpass';
  frequency = new FakeAudioParam(350);
  Q = new FakeAudioParam(1);
  gain = new FakeAudioParam(0);
  detune = new FakeAudioParam(0);
}

export class FakeDelayNode extends FakeAudioNode {
  delayTime = new FakeAudioParam(0);
  constructor(context: FakeAudioContext, public maxDelayTime = 1) {
    super(context);
  }
}

export class FakeDynamicsCompressorNode extends FakeAudioNode {
  threshold = new FakeAudioParam(-24);
  knee = new FakeAudioParam(30);
  ratio = new FakeAudioParam(12);
  attack = new FakeAudioParam(0.003);
  release = new FakeAudioParam(0.25);
  reduction = 0;
}

export class FakeWaveShaperNode extends FakeAudioNode {
  curve: Float32Array | null = null;
  oversample: string = 'none';
}

export class FakeConvolverNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  normalize = true;
}

export class FakeStereoPannerNode extends FakeAudioNode {
  pan = new FakeAudioParam(0);
}

export class FakePannerNode extends FakeAudioNode {
  panningModel: string = 'equalpower';
  distanceModel: string = 'inverse';
  refDistance = 1;
  rolloffFactor = 1;
  positionX = new FakeAudioParam(0);
  positionY = new FakeAudioParam(0);
  positionZ = new FakeAudioParam(0);

  setPosition(x: number, y: number, z: number): void {
    this.positionX.value = x;
    this.positionY.value = y;
    this.positionZ.value = z;
  }
}

/** Fausse forme d'onde périodique. */
export class FakePeriodicWave {
  constructor(
    readonly real: Float32Array,
    readonly imag: Float32Array,
  ) {}
}

export class FakeOscillatorNode extends FakeAudioNode {
  type: string = 'sine';
  periodicWave: FakePeriodicWave | null = null;

  setPeriodicWave(wave: FakePeriodicWave): void {
    this.periodicWave = wave;
    this.type = 'custom';
  }

  frequency = new FakeAudioParam(440);
  detune = new FakeAudioParam(0);
  started = false;
  stopped = false;
  override numberOfInputs = 0;

  start(_when?: number): void {
    this.started = true;
  }

  stop(_when?: number): void {
    this.stopped = true;
  }
}

export class FakeAnalyserNode extends FakeAudioNode {
  fftSize = 2048;
  smoothingTimeConstant = 0.8;
  minDecibels = -100;
  maxDecibels = -30;

  get frequencyBinCount(): number {
    return this.fftSize / 2;
  }

  getByteFrequencyData(arr: Uint8Array): void {
    arr.fill(0);
  }

  getByteTimeDomainData(arr: Uint8Array): void {
    arr.fill(128);
  }

  getFloatTimeDomainData(arr: Float32Array): void {
    arr.fill(0);
  }

  getFloatFrequencyData(arr: Float32Array): void {
    arr.fill(-Infinity);
  }
}

export class FakeChannelSplitterNode extends FakeAudioNode {
  constructor(context: FakeAudioContext, numberOfOutputs = 6) {
    super(context);
    this.numberOfOutputs = numberOfOutputs;
  }
}

export class FakeChannelMergerNode extends FakeAudioNode {
  constructor(context: FakeAudioContext, numberOfInputs = 6) {
    super(context);
    this.numberOfInputs = numberOfInputs;
  }
}

export class FakeMediaElementAudioSourceNode extends FakeAudioNode {
  override numberOfInputs = 0;
  constructor(context: FakeAudioContext, public mediaElement: HTMLMediaElement) {
    super(context);
  }
}

export class FakeAudioBufferSourceNode extends FakeAudioNode {
  buffer: FakeAudioBuffer | null = null;
  playbackRate = new FakeAudioParam(1);
  loop = false;
  started = false;
  stopped = false;
  override numberOfInputs = 0;

  start(_when?: number, _offset?: number, _duration?: number): void {
    this.started = true;
  }

  stop(_when?: number): void {
    this.stopped = true;
  }
}

export class FakeAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];

  constructor(options: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.numberOfChannels = options.numberOfChannels;
    this.length = options.length;
    this.sampleRate = options.sampleRate;
    this.channels = Array.from({ length: options.numberOfChannels }, () => new Float32Array(options.length));
  }

  get duration(): number {
    return this.length / this.sampleRate;
  }

  getChannelData(c: number): Float32Array {
    const data = this.channels[c];
    if (!data) {
      throw new RangeError(`Canal ${c} inexistant`);
    }
    return data;
  }
}

export class FakeAudioContext {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 0;
  sampleRate = 44100;
  createdNodes: FakeAudioNode[] = [];
  destination: FakeAudioNode = new FakeAudioNode(this);
  audioWorklet = { addModule: (_url: string) => Promise.resolve() };

  private track<T extends FakeAudioNode>(node: T): T {
    this.createdNodes.push(node);
    return node;
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createGain(): FakeGainNode {
    return this.track(new FakeGainNode(this));
  }

  createBiquadFilter(): FakeBiquadFilterNode {
    return this.track(new FakeBiquadFilterNode(this));
  }

  createDelay(maxDelayTime = 1): FakeDelayNode {
    return this.track(new FakeDelayNode(this, maxDelayTime));
  }

  createDynamicsCompressor(): FakeDynamicsCompressorNode {
    return this.track(new FakeDynamicsCompressorNode(this));
  }

  createWaveShaper(): FakeWaveShaperNode {
    return this.track(new FakeWaveShaperNode(this));
  }

  createConvolver(): FakeConvolverNode {
    return this.track(new FakeConvolverNode(this));
  }

  createStereoPanner(): FakeStereoPannerNode {
    return this.track(new FakeStereoPannerNode(this));
  }

  createPanner(): FakePannerNode {
    return this.track(new FakePannerNode(this));
  }

  createPeriodicWave(
    real: Float32Array | number[],
    imag: Float32Array | number[],
    _constraints?: { disableNormalization?: boolean },
  ): FakePeriodicWave {
    return new FakePeriodicWave(Float32Array.from(real), Float32Array.from(imag));
  }

  createOscillator(): FakeOscillatorNode {
    return this.track(new FakeOscillatorNode(this));
  }

  createAnalyser(): FakeAnalyserNode {
    return this.track(new FakeAnalyserNode(this));
  }

  createChannelSplitter(n = 6): FakeChannelSplitterNode {
    return this.track(new FakeChannelSplitterNode(this, n));
  }

  createChannelMerger(n = 6): FakeChannelMergerNode {
    return this.track(new FakeChannelMergerNode(this, n));
  }

  createMediaElementSource(el: HTMLMediaElement): FakeMediaElementAudioSourceNode {
    return this.track(new FakeMediaElementAudioSourceNode(this, el));
  }

  createBufferSource(): FakeAudioBufferSourceNode {
    return this.track(new FakeAudioBufferSourceNode(this));
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer({ numberOfChannels, length, sampleRate });
  }
}

/**
 * Remplace globalThis.AudioContext (et webkitAudioContext) par FakeAudioContext.
 * Retourne une fonction qui restaure les valeurs précédentes.
 */
export function installFakeAudioContext(): () => void {
  const g = globalThis as Record<string, unknown>;
  const previous = { AudioContext: g['AudioContext'], webkitAudioContext: g['webkitAudioContext'] };
  g['AudioContext'] = FakeAudioContext;
  g['webkitAudioContext'] = FakeAudioContext;
  return () => {
    g['AudioContext'] = previous.AudioContext;
    g['webkitAudioContext'] = previous.webkitAudioContext;
  };
}

/**
 * Double d'OfflineAudioContext : `startRendering` traverse les `suspend(t)` programmés dans l'ordre
 * (chacun attend `resume()`), puis résout un tampon silencieux de la taille demandée.
 * `decodeAudioData` renvoie `FakeOfflineAudioContext.nextDecoded` (ou rejette si c'est une erreur).
 */
export class FakeOfflineAudioContext extends FakeAudioContext {
  /** Contextes créés (dans l'ordre). */
  static instances: FakeOfflineAudioContext[] = [];
  /** Résultat du prochain décodage. */
  static nextDecoded: FakeAudioBuffer | Error = new FakeAudioBuffer({ numberOfChannels: 2, length: 44100, sampleRate: 44100 });
  /** Remplit le tampon rendu avant résolution (facultatif). */
  static fill: ((buffer: FakeAudioBuffer) => void) | null = null;

  readonly length: number;
  readonly numberOfChannels: number;
  renderingStarted = false;
  readonly suspendTimes: number[] = [];
  private readonly suspends: { time: number; resolve: () => void }[] = [];
  private resumeWaiter: (() => void) | null = null;

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    super();
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    FakeOfflineAudioContext.instances.push(this);
  }

  decodeAudioData(_data: ArrayBuffer): Promise<FakeAudioBuffer> {
    const next = FakeOfflineAudioContext.nextDecoded;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }

  override suspend(time?: number): Promise<void> {
    if (time === undefined) return super.suspend();
    this.suspendTimes.push(time);
    return new Promise<void>((resolve) => this.suspends.push({ time, resolve }));
  }

  override resume(): Promise<void> {
    this.state = 'running';
    const w = this.resumeWaiter;
    this.resumeWaiter = null;
    w?.();
    return Promise.resolve();
  }

  async startRendering(): Promise<FakeAudioBuffer> {
    this.renderingStarted = true;
    this.state = 'running';
    for (const s of [...this.suspends].sort((a, b) => a.time - b.time)) {
      this.state = 'suspended';
      const resumed = new Promise<void>((r) => (this.resumeWaiter = r));
      s.resolve();
      await resumed;
    }
    const buffer = new FakeAudioBuffer({ numberOfChannels: this.numberOfChannels, length: this.length, sampleRate: this.sampleRate });
    FakeOfflineAudioContext.fill?.(buffer);
    this.state = 'closed';
    return buffer;
  }
}

/** Remplace globalThis.OfflineAudioContext par FakeOfflineAudioContext ; renvoie la fonction de restauration. */
export function installFakeOfflineAudioContext(): () => void {
  const g = globalThis as Record<string, unknown>;
  const previous = g['OfflineAudioContext'];
  FakeOfflineAudioContext.instances = [];
  FakeOfflineAudioContext.fill = null;
  FakeOfflineAudioContext.nextDecoded = new FakeAudioBuffer({ numberOfChannels: 2, length: 44100, sampleRate: 44100 });
  g['OfflineAudioContext'] = FakeOfflineAudioContext;
  return () => {
    g['OfflineAudioContext'] = previous;
  };
}
