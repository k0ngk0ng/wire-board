import "./fluency-report.css";

export type FluencyMetrics = {
  name: "normal" | "delayed" | "mixed";
  seat: number;
  touch: boolean;
  responseP95US: number;
  responseP99US: number;
  responseMaxUS: number;
  rafP95US: number;
  visiblePerSecondMilli: number;
  visibleIntervalP95US: number;
  worldPermille: number;
  rttP50US: number;
  ackP95US: number;
  bytes: number;
};

const networkNames = {
  normal: "正常",
  delayed: "150ms RTT · 抖动",
  mixed: "快慢同局",
};
const milliseconds = (value: number) => (value / 1000).toFixed(1);

export function FluencyReport({
  realtime,
  performance,
  passed = true,
}: {
  realtime?: boolean;
  performance?: FluencyMetrics[];
  passed?: boolean;
}) {
  if (!realtime) return null;
  if (!performance?.length)
    return (
      <p>
        {passed ? "历史版本：未记录流畅度实测" : "配置场景流畅度实测未通过"}
      </p>
    );
  return (
    <figure className="st-fluency">
      <figcaption>配置场景流畅度实测{passed ? "通过" : "未通过"}</figcaption>
      <table>
        <thead>
          <tr>
            <th>网络 / 设备</th>
            <th>响应 P95 / P99 / 最大</th>
            <th>可见推进 / 间隔 P95</th>
            <th>RAF P95</th>
            <th>权威进度</th>
            <th>RTT / ACK P95</th>
          </tr>
        </thead>
        <tbody>
          {performance.map((row) => (
            <tr key={row.name + row.seat}>
              <th>
                {networkNames[row.name]} · {row.touch ? "触屏" : "键盘"}
              </th>
              <td>
                {milliseconds(row.responseP95US)} /{" "}
                {milliseconds(row.responseP99US)} /{" "}
                {milliseconds(row.responseMaxUS)} ms
              </td>
              <td>
                {(row.visiblePerSecondMilli / 1000).toFixed(1)}/s ·{" "}
                {milliseconds(row.visibleIntervalP95US)} ms
              </td>
              <td>{milliseconds(row.rafP95US)} ms</td>
              <td>{(row.worldPermille / 10).toFixed(1)}%</td>
              <td>
                {milliseconds(row.rttP50US)} / {milliseconds(row.ackP95US)} ms
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export function FailureEvidence({
  digest,
  evidence,
  performance,
}: {
  digest: string;
  evidence?: boolean;
  performance?: FluencyMetrics[];
}) {
  return (
    <div>
      <FluencyReport realtime performance={performance} passed={false} />
      {evidence && (
        <a href={"/api/studio/evidence/" + digest} download>
          下载原始实测证据
        </a>
      )}
    </div>
  );
}
