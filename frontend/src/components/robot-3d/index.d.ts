import React from 'react';
import { RobotControl, RobotMascotProps } from './RobotMascot';

export { RobotControl, RobotMascotProps };

export interface MascotProps {
  control?: React.RefObject<RobotControl | null>;
  intro?: boolean;
  accent?: string;
  jetColor?: string;
  jetpack?: boolean;
  messages?: { hi?: string; bye?: string };
  contentWidth?: number;
}

/** Options for mountRobot; same as the component props, but `control` is the object itself. */
export interface MountRobotOptions extends Omit<RobotMascotProps, 'control' | 'className' | 'style' | 'size'> {
  control?: RobotControl | null;
}

export declare const RobotMascot: React.FC<RobotMascotProps>;
export declare const Mascot: React.FC<MascotProps>;
export declare const RobotDemo: React.FC;
export declare function mountRobot(container: HTMLElement, options?: MountRobotOptions): { dispose: () => void };
export declare function hasWebGL2(): boolean;
export default RobotMascot;
