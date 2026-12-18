import type { IOSnapshot } from '../../../types';

interface GenericPlantProps {
  io: IOSnapshot;
}

/** 通用场景：直接展示 Y0~Y7 输出灯 */
export function GenericPlant({ io }: GenericPlantProps) {
  return (
    <div className="lm-plant lm-plant--generic">
      <div className="lm-plant__board" role="img" aria-label="输出指示灯板">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
          <span
            key={index}
            className={`lm-plant__lamp${io.outputs[index] ? ' is-on' : ''}`}
            title={`Y${index}`}
          >
            Y{index}
          </span>
        ))}
      </div>
      <div className="lm-plant__info">
        <span className="lm-plant__meta">通用场景：输出灯由扫描结果驱动</span>
      </div>
    </div>
  );
}

export default GenericPlant;
