import React from 'react';

/**
 * Live values the page writes every frame (pose, move, face, jetpack, ...).
 * The robot sets `failed` when WebGL is unavailable.
 */
export interface RobotControl {
  failed?: boolean;
  [key: string]: unknown;
}

export interface RobotMascotProps {
  size?: number;
  accent?: string;
  interactive?: boolean;
  shadow?: boolean;
  autoWave?: boolean;
  jetpack?: boolean;
  jetColor?: string;
  control?: React.RefObject<RobotControl | null>;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (event?: unknown) => void;
}

declare const RobotMascot: React.FC<RobotMascotProps>;

export default RobotMascot;
