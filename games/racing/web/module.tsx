import { useEffect, useId, useState } from "react";
import catalog from "./catalog";
import {
  defineGame,
  type OptionsProps,
  type PreparationProps,
} from "../../../web/src/game-api/module";
import { Board } from "./Board";
import { Cover } from "./Cover";
import { seatColors, type Options, type View } from "./types";
import {
  classicDefaultTrack,
  classicTrackNames,
  classicVehicles,
  isModernCar,
  classicVehicleByID,
  classicDefaultVehicleForSeat,
} from "./classic-catalog";
import { classicLegacySounds } from "./classic-loading";
import { formatLeaderGap } from "./classic-time-gap";
import { classicSeatColor } from "./classic-minimap";
import { paintChoices, paintedPreview, vehiclePaint } from "./vehicle-paint";
function LapsStepper({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (laps: number) => void;
  disabled: boolean;
}) {
  const inputId = useId();
  const clamped = Math.max(
    1,
    Math.min(10, Math.trunc(Number.isFinite(value) ? value : 3)),
  );
  const [draft, setDraft] = useState(String(clamped));
  useEffect(() => {
    setDraft(String(clamped));
  }, [clamped]);
  const commit = (next: number) => {
    const valid = Math.max(1, Math.min(10, Math.trunc(next)));
    setDraft(String(valid));
    if (valid !== clamped) onChange(valid);
  };
  return (
    <div className="racing-laps-field">
      <label htmlFor={inputId}>比赛圈数</label>
      <div className="racing-laps-stepper" data-racing-laps-stepper>
        <button
          type="button"
          className="racing-laps-step"
          aria-label="减少圈数"
          disabled={disabled || clamped <= 1}
          onClick={() => commit(clamped - 1)}
        >
          −
        </button>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          aria-label="比赛圈数"
          min={1}
          max={10}
          step={1}
          disabled={disabled}
          value={draft}
          onChange={(e) => {
            const rawText = e.target.value;
            setDraft(rawText);
            if (!/^\d+$/.test(rawText)) return;
            const parsed = Number(rawText);
            if (parsed >= 1 && parsed <= 10 && parsed !== clamped) {
              onChange(parsed);
            }
          }}
          onBlur={() => {
            const parsed = Number(draft);
            if (Number.isFinite(parsed) && draft.trim() !== "") {
              commit(parsed);
            } else {
              setDraft(String(clamped));
            }
          }}
        />
        <button
          type="button"
          className="racing-laps-step"
          aria-label="增加圈数"
          disabled={disabled || clamped >= 10}
          onClick={() => commit(clamped + 1)}
        >
          ＋
        </button>
      </div>
    </div>
  );
}
function OptionsForm({ value, onChange, disabled }: OptionsProps<Options>) {
  const previewTrack = Object.hasOwn(classicTrackNames, value.track)
    ? value.track as keyof typeof classicTrackNames
    : classicDefaultTrack;
  return (
    <div className="racing-options">
      <div className="racing-track-choice">
        <img
          className="racing-track-preview"
          data-racing-preview="track"
          src={`/racing/v3/previews/tracks/${previewTrack}.webp`}
          alt={`${classicTrackNames[previewTrack]}路线缩略图`}
          width={384}
          height={216}
        />
        <label>
        赛道
        <select
          aria-label="赛道"
          disabled={disabled}
          value={value.track}
          onChange={(e) =>
            onChange({ ...value, track: e.target.value as Options["track"] })
          }
        >
          {Object.entries(classicTrackNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        </label>
      </div>
      <label>
        时段
        <select
          aria-label="时段"
          disabled={disabled}
          value={value.timeOfDay ?? "day"}
          onChange={(e) =>
            onChange({ ...value, timeOfDay: e.target.value as "day" | "night" })
          }
        >
          <option value="day">白天</option>
          <option value="night">夜间</option>
        </select>
      </label>
      <LapsStepper
        value={value.laps}
        disabled={disabled}
        onChange={(laps) => onChange({ ...value, laps })}
      />
      <p>
        2～8 人同时竞速，可添加电脑。车型在等待房间选择；首车过线后，其余车辆有
        30 秒完成比赛。
      </p>
    </div>
  );
}
function Preparation({ room, options, busy, prepare, renderSeat, host }: PreparationProps<Options>) {
  const mine = room.you;
  function controls(seat: number) {
    const player = room.seats[seat];
    if (!player || mine < 0 || room.spectating || !room.seats[mine] || (seat !== mine && !(host && player.bot)))
      return;
    return (
      <VehicleChoice
        seat={seat}
        options={options}
        busy={busy}
        prepare={prepare}
        bot={player.bot ? player.name : undefined}
      />
    );
  }
  if (!renderSeat) return controls(mine) ?? null;
  return (
    <div className="seats-grid racing-preparation-seats">
      {Array.from({ length: room.capacity }, (_, seat) => renderSeat(seat, controls(seat)))}
    </div>
  );
}

function vehiclePreviewURL(id: string) {
  const key = classicVehicleByID(id).paintKey;
  const origin = import.meta.env?.VITE_CDN_ORIGIN;
  return key && origin ? new URL(key, origin).href : `/racing/v3/previews/paint/${id}.webp`;
}

function VehiclePreview({
  id,
  name,
  paint,
  badge = false,
}: {
  id: string;
  name: string;
  paint: string;
  badge?: boolean;
}) {
  const [preview, setPreview] = useState<{ key: string; src: string }>();
  const key = id + paint;
  useEffect(() => {
    let active = true;
    const render = isModernCar(id)
      ? import("./modern-preview").then(({ modernPreview }) => modernPreview(id, paint))
      : paintedPreview(vehiclePreviewURL(id), paint);
    void render
      .then((src) => {
        if (active) setPreview({ key, src });
      })
      .catch(() => {
        if (active) setPreview(undefined);
      });
    return () => {
      active = false;
    };
  }, [id, paint, key]);
  return (
    <img
      className={badge ? undefined : "racing-vehicle-preview"}
      data-racing-preview={badge ? undefined : "vehicle"}
      data-racing-paint-color={paint}
      src={preview?.key === key ? preview.src : undefined}
      alt={badge ? name : `${name}外观缩略图`}
      width={badge ? 56 : 381}
      height={badge ? 26 : 178}
    />
  );
}

function VehicleChoice({
  seat,
  bot,
  options,
  busy,
  prepare,
}: Pick<PreparationProps<Options>, "options" | "busy" | "prepare"> & { seat: number; bot?: string }) {
  const id = options.vehicles?.[seat] ?? classicDefaultVehicleForSeat(seat);
  const vehicle = classicVehicleByID(id);
  const selected = options.paints?.[seat] ?? "seat";
  const paint = vehiclePaint(selected, seat);
  return (
    <div className="racing-preparation">
      <VehiclePreview id={vehicle.id} name={vehicle.name} paint={paint} />
      {bot ? (
        <strong className="racing-bot-vehicle">{vehicle.name}</strong>
      ) : (
        <label>
          车型
          <select
            aria-label="车型"
            value={id}
            disabled={busy}
            onChange={(e) => prepare({ type: "vehicle", vehicle: e.target.value })}
          >
            {classicVehicles.map((v) => (
              <option value={v.id} key={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!bot && (
        <span aria-label="车型参数">
          {vehicle.mass} kg · {vehicle.maxSpeedKmh} km/h
        </span>
      )}
      <label className="racing-paint">
        <span>车漆</span>
        <span className="racing-paint-choice">
          <i style={{ background: paint }} aria-hidden="true" />
          <select
            aria-label={bot ? bot + "车漆" : "车漆"}
            data-racing-paint={seat}
            value={selected}
            disabled={busy}
            onChange={(e) =>
              prepare({ type: "paint", paint: e.target.value, ...(bot ? { botSeat: seat } : {}) })
            }
          >
            {paintChoices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </span>
      </label>
    </div>
  );
}
function WaitingSeatBadge({
  options,
  seat,
}: {
  options: Options;
  seat: number;
}) {
  const id = options.vehicles?.[seat] ?? classicDefaultVehicleForSeat(seat);
  const vehicle = classicVehicleByID(id);
  const color = classicSeatColor(seat);
  return (
    <span
      className="racing-seat-vehicle"
      tabIndex={0}
      title={vehicle.name}
      aria-label={vehicle.name}
      data-racing-seat-vehicle={vehicle.id}
      data-racing-seat-color={color}
      style={{
        borderColor: color,
        boxShadow: `inset 3px 0 0 ${color}`,
      }}
    >
      <VehiclePreview id={vehicle.id} name={vehicle.name} paint={vehiclePaint(options.paints?.[seat],seat)} badge />
      <span className="racing-seat-vehicle-tip" role="tooltip">
        {vehicle.name}
      </span>
    </span>
  );
}
export default defineGame<View, Options>({
  ...catalog,
  asyncBoard: true,
  assetLoading: "board",
  seatColor: classicSeatColor,
  resources: (room, media) => {
    const data = room.game?.data as View | undefined;
    if (
      data?.physics === 3 ||
      (data?.track.id && data.track.id in classicTrackNames)
    )
      return classicLegacySounds;
    return Object.keys(media).filter((path) => path.startsWith("/racing/v1/"));
  },
  defaultOptions: { track: classicDefaultTrack, laps: 3, timeOfDay: "day" },
  Board,
  Cover,
  Options: OptionsForm,
  WaitingSeats: Preparation,
  WaitingSeatBadge,
  PlayerSummary: ({ room, data: d, seat }) => {
    const c = d.cars.find((c) => c.seat === seat);
    if (!c) return null;
    const gap =
      d.phase !== "countdown"
        ? formatLeaderGap(c.gapMs ?? 0, c.gapLaps ?? 0)
        : "";
    return (
      <div className="racing-player-summary" data-racing-seat={seat}>
        <strong>
          <i
            aria-hidden="true"
            style={{
              background:
                d.physics === 3
                  ? classicSeatColor(seat)
                  : seatColors[seat % seatColors.length],
            }}
          />
          第 {c.rank} 名{room.you === seat && !room.spectating ? " · 你" : ""}
          {gap ? ` · ${gap}` : ""}
        </strong>
        <span>
          {c.vehicle && `${classicVehicleByID(c.vehicle).name} · `}
          {c.finishAt
            ? "已冲线"
            : `${Math.min(c.lap + 1, d.options.laps)} / ${d.options.laps} 圈`}
          {c.offroad && !c.finishAt ? " · 路外" : ""}
        </span>
      </div>
    );
  },
  Rules: () => (
    <div className="racing-rules">
      <p>
        2～8 人的追车视角竞速，全自动挡。3 秒发车灯后同时起步，支持 1～10
        圈自定义比赛，按最终过线先后排名。创建房间默认选择上海国际赛车场，可改选其他赛道或切换昼夜。上海国际赛车场单圈 5.451 公里，采用错列发车，第一圈绕场后通过主直道的黑白格线计圈。等待房间可选 {classicVehicles.length} 款车。特斯拉 Model S Plaid 为单速四驱，Model 3 为单速后驱，两款车前进时都显示 D，松开油门时减速更明显。福特 Mustang Dark Horse 为六挡后驱，布加迪威龙 Veyron Super Sport 为七挡四驱。三菱 Lancer Evolution X 为五挡四驱，保时捷 718 Spyder RS 为七挡后驱，斯柯达明锐旅行版为七挡前驱，丰田 Sprinter Trueno AE86 为五挡后驱。等待房间可为自己的车选择车漆，房主也可以为电脑选色。车漆默认跟随席位，可选同色。赛道图和排名始终用席位颜色区分玩家。
      </p>
      <p>
        沿赛道正向绕行一周后增加圈数；离开路面再返回仍能继续计圈。比赛实时显示与其他车辆的差距时间（领先、时间差或落后圈数），按车型播放电机声或引擎声，刹车时可听到轮胎声，并按距离播放近处撞击声，远处他车撞击不播报。附着由轮胎下的实际地面材质决定，坡度影响行驶。车身可以相撞，没有攻击或防御道具。
      </p>
      <p>
        首车冲线后，其他车辆有 30 秒完赛；比赛总时限为 20
        分钟。未完赛者按有效赛道进度排序，完全没有进度时为和局。计时与圈数由服务器判定。
      </p>
      <p>
        默认键位：W／↑ 加速，S／↓ 刹车，停稳后继续按住可倒车；A／D 或 ←／→
        转向，空格手刹，R 重置。 C 循环切换近追车、远追车、引擎盖和驾驶舱；按住
        B 向后看，松开恢复所选视角；按住 H 鸣笛。 F3 切换最大绘距，F5
        显示或隐藏仪表，F7 开关后视镜，F11／F12 调整普通窗口的视区大小，全屏时画面自动铺满，M
        打开赛道地图。 可在平台「控制器设置」改键。
      </p>
      <p>
        标准映射手柄：左摇杆或十字键转向，右扳机油门、左扳机制动，下方面键手刹、上方面键后视、左方面键重置；L1
        切换视角，R1 鸣笛，Start 打开地图。按钮和轴均可在「控制器设置」调整。
        手机使用画面内左侧的两个转向箭头、右侧的刹车和油门，手刹作为小按钮放在右下边缘；视角、后视和喇叭另有按钮，可多指同时操作。离开页面会释放操作；空闲不会自动托管，可通过平台入口手动开启或取消托管。
      </p>
      <p>
        按 R 可在行驶中复位到当前位置附近的道路，等待 2 秒重新起步，已完成圈数保留。
        点开赛道图后可拖动、滚轮或双指缩放，小地图支持拖动定位。
      </p>
      <details>
        <summary>素材与许可</summary>
        <p>
          三菱 Evo X、保时捷 718 Spyder RS、斯柯达明锐旅行版、特斯拉 Model 3 和丰田 AE86 使用玩家提供的模型，保留原车方向盘和仪表台。特斯拉 Model S Plaid、福特野马和布加迪威龙使用 Three.js 自制模型。这八款车使用合成动力音效。上海国际赛车场由 Three.js 建模，平面数据来自 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap 贡献者</a>（ODbL），高程参考 OpenF1 公开定位。其余五条赛道、八款经典车型与发动机音频参考《极品飞车 4》PC
          原始资源，格式转换保留来源及摘要；道路与驾驶由项目独立实现。旧版地图总览使用{" "}
          <a
            href="https://kenney.nl/assets/racing-pack"
            target="_blank"
            rel="noreferrer"
          >
            Kenney Racing Pack
          </a>
          （CC0）；封面原创；赛车引擎为 domasx2 的 CC0 素材，轮胎声为 Tom
          Haigh／qubodup 的 CC BY 3.0
          素材，经过裁剪和音量调整。全部音效由平台统一静音控制。
        </p>
        <p>
          <a href="/racing/v3/manifest.json" target="_blank" rel="noreferrer">
            完整素材来源与署名
          </a>
        </p>
      </details>
    </div>
  ),
});
