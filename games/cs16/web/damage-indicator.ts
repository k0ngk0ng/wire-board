export type DamageSides = { front: number; rear: number; left: number; right: number; flash: number };

const QUARTER_COS = [1000, 995, 981, 957, 924, 882, 831, 773, 707, 634, 556, 471, 383, 290, 195, 98, 0] as const;
const EDGE_MS = 1100;
const FLASH_MS = 380;
const THRESHOLD = 300;

function quarterCos(index: number): number {
  const slot = ((index % 64) + 64) % 64;
  if (slot <= 16) return QUARTER_COS[slot];
  if (slot <= 32) return -QUARTER_COS[32 - slot];
  if (slot <= 48) return -QUARTER_COS[slot - 32];
  return QUARTER_COS[64 - slot];
}

function cosInt(angle: number): number {
  const normalized = ((Math.round(angle) % 65536) + 65536) % 65536;
  const slot = Math.floor(normalized / 1024);
  const remainder = normalized - slot * 1024;
  return Math.trunc((quarterCos(slot) * (1024 - remainder) + quarterCos(slot + 1) * remainder) / 1024);
}

function sinInt(angle: number): number {
  return cosInt(angle + 49152);
}

type Channel = { peak: number; at: number };

function decay(channel: Channel, now: number, duration: number): number {
  if (channel.peak <= 0) return 0;
  const elapsed = now - channel.at;
  if (elapsed <= 0) return channel.peak;
  if (elapsed >= duration) return 0;
  return Math.trunc((channel.peak * (duration - elapsed)) / duration);
}

export class DamageIndicator {
  private front: Channel = { peak: 0, at: 0 };
  private rear: Channel = { peak: 0, at: 0 };
  private left: Channel = { peak: 0, at: 0 };
  private right: Channel = { peak: 0, at: 0 };
  private flash: Channel = { peak: 0, at: 0 };

  hit(dir: number, yaw: number, amount: number, at: number) {
    const now = Math.round(at);
    const sector = Math.round(dir);
    const boost = Math.min(1000, Math.max(250, Math.round(amount) * 16));
    const currentFlash = decay(this.flash, now, FLASH_MS);
    this.flash = { peak: Math.max(currentFlash, boost), at: now };
    if (sector === 17) {
      this.front = { peak: 1000, at: now };
      this.rear = { peak: 1000, at: now };
      this.left = { peak: 1000, at: now };
      this.right = { peak: 1000, at: now };
      return;
    }
    if (sector < 1 || sector > 16) return;
    const relative = (sector - 1) * 4096 - Math.round(yaw);
    const forwardDot = cosInt(relative);
    const leftDot = sinInt(relative);
    if (forwardDot > THRESHOLD) this.front = { peak: Math.max(decay(this.front, now, EDGE_MS), forwardDot), at: now };
    if (forwardDot < -THRESHOLD) this.rear = { peak: Math.max(decay(this.rear, now, EDGE_MS), -forwardDot), at: now };
    if (leftDot > THRESHOLD) this.left = { peak: Math.max(decay(this.left, now, EDGE_MS), leftDot), at: now };
    if (leftDot < -THRESHOLD) this.right = { peak: Math.max(decay(this.right, now, EDGE_MS), -leftDot), at: now };
  }

  sample(at: number): DamageSides {
    const now = Math.round(at);
    return {
      front: decay(this.front, now, EDGE_MS),
      rear: decay(this.rear, now, EDGE_MS),
      left: decay(this.left, now, EDGE_MS),
      right: decay(this.right, now, EDGE_MS),
      flash: decay(this.flash, now, FLASH_MS),
    };
  }

  reset() {
    this.front = { peak: 0, at: 0 };
    this.rear = { peak: 0, at: 0 };
    this.left = { peak: 0, at: 0 };
    this.right = { peak: 0, at: 0 };
    this.flash = { peak: 0, at: 0 };
  }
}
