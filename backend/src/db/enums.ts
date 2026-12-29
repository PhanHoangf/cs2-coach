// The values of the PostgreSQL enum types (docs/relational-data-model/schema.md, "Enum types").
// Adding a value needs a migration (ALTER TYPE).
import type { DemoMeta } from '../demos/demos.service';
import type { HitGroup, PlayerInfo, Side, UtilityType, ValveMatchStatus, ValveMode } from '../types';

export const DEMO_STATUS = ['queued', 'parsing', 'ready', 'error'] as const;
export const DEMO_STATUS_ENUM = 'demo_status';

export const DEMO_SOURCE = ['upload', 'valve'] as const;
export const DEMO_SOURCE_ENUM = 'demo_source';

export const VALVE_MATCH_STATUS = [
  'pending',
  'available',
  'queued',
  'downloading',
  'added',
  'expired',
  'skipped',
  'failed',
] as const;
export const VALVE_MATCH_STATUS_ENUM = 'valve_match_status';

export const VALVE_MODE = ['premier', 'competitive', 'wingman', 'other'] as const;
export const VALVE_MODE_ENUM = 'valve_mode';

export const SIDE = ['T', 'CT'] as const;
export const SIDE_ENUM = 'side';

export const TEAM = ['A', 'B'] as const;
export const TEAM_ENUM = 'team';

export const HIT_GROUP = [
  'head',
  'neck',
  'chest',
  'stomach',
  'left_arm',
  'right_arm',
  'left_leg',
  'right_leg',
  'generic',
] as const;
export const HIT_GROUP_ENUM = 'hit_group';

export const UTILITY_TYPE = ['smoke', 'flash', 'he', 'molotov', 'decoy'] as const;
export const UTILITY_TYPE_ENUM = 'utility_type';

export const COACH_ROLE = ['user', 'assistant'] as const;
export const COACH_ROLE_ENUM = 'coach_role';

export const COACH_TURN_KIND = ['report', 'chat'] as const;
export const COACH_TURN_KIND_ENUM = 'coach_turn_kind';

export const COACH_BLOCK_TYPE = ['text', 'thinking', 'redacted_thinking', 'other'] as const;
export const COACH_BLOCK_TYPE_ENUM = 'coach_block_type';

// Compile-time only: each array holds exactly the values of its domain union, checked both ways.
// The coach enums have no exported domain union to check against.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
type Values<T extends readonly unknown[]> = T[number];

export type EnumChecks = [
  Assert<Same<Values<typeof DEMO_STATUS>, DemoMeta['status']>>,
  Assert<Same<Values<typeof DEMO_SOURCE>, NonNullable<DemoMeta['source']>>>,
  Assert<Same<Values<typeof VALVE_MATCH_STATUS>, ValveMatchStatus>>,
  Assert<Same<Values<typeof VALVE_MODE>, ValveMode>>,
  Assert<Same<Values<typeof SIDE>, Side>>,
  Assert<Same<Values<typeof TEAM>, PlayerInfo['team']>>,
  Assert<Same<Values<typeof HIT_GROUP>, HitGroup>>,
  Assert<Same<Values<typeof UTILITY_TYPE>, UtilityType>>,
];
