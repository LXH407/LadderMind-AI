/**
 * 跨设备同步的可插拔接口（阶段 4 remote 尚未定型，这里只留契约与空实现）。
 *
 * TODO(阶段 4)：把 `publishTutorEvent` 接到 `remote/transport` 的 tutor topic，
 * host 端在 `publish` 时下发 verdict/blindspot，client 端订阅 `subscribeTutorEvents` 渲染。
 * 本阶段**不引用** remote API，避免与并行开发中的 remote 契约耦合。
 */
import type { TutorSyncEvent } from '../types/tutor';

export type TutorEventSubscriber = (event: TutorSyncEvent) => void;

const subscribers = new Set<TutorEventSubscriber>();

/**
 * 发布一条反向教学事件。
 * 当前实现只做本地分发（供 UI 自测 / 日志），不做任何网络发送。
 */
export function publishTutorEvent(event: TutorSyncEvent): void {
  // TODO(阶段 4)：接入 remote 的 tutor 通道：
  //   transport.publish('tutor', toWirePayload(event))
  // 现在保持空实现，确保删除 remote 模块后本功能仍可编译。
  subscribers.forEach((subscriber) => {
    try {
      subscriber(event);
    } catch {
      /* 单个订阅者异常不影响主流程 */
    }
  });
}

/** 订阅反向教学事件；返回取消订阅函数 */
export function subscribeTutorEvents(subscriber: TutorEventSubscriber): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}
