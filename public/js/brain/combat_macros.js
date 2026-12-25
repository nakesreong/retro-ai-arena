// 6-Button Fighting Game Combat Macro Sequences (facing-aware)

export function buildMacroSteps(move, facesLeft = true) {
  const fwd = facesLeft ? "LEFT" : "RIGHT";
  const back = facesLeft ? "RIGHT" : "LEFT";

  switch (move) {
    case "uppercut":
      return [
        { hold: ["DOWN"], ms: 50 },
        { hold: ["DOWN", "HP"], ms: 125 }
      ];
    case "run_in_uppercut":
      return [
        { hold: [fwd, "RUN"], ms: 165, gap: 18 },
        { hold: ["DOWN"], ms: 42 },
        { hold: ["DOWN", "HP"], ms: 120 }
      ];
    case "dash_in":
      return [{ hold: [fwd, "RUN"], ms: 145 }];
    case "step_back":
      return [{ hold: [back], ms: 150 }];
    case "jump_in_kick":
      return [
        { hold: ["UP", fwd], ms: 140 },
        { hold: [fwd, "HK"], ms: 140 }
      ];
    case "crossup_escape":
      return [
        { hold: ["UP", fwd], ms: 195 },
        { hold: [fwd, "LK"], ms: 120 }
      ];
    case "crouch_punish":
      return [
        { hold: ["DOWN", "BLK"], ms: 165, gap: 20 },
        { hold: ["DOWN", "HP"], ms: 120 }
      ];
    case "block_counter":
      return [
        { hold: ["BLK"], ms: 160, gap: 20 },
        { hold: ["DOWN", "HP"], ms: 120 }
      ];
    case "pressure_chain":
      return [
        { hold: [fwd, "RUN"], ms: 110, gap: 16 },
        { hold: ["HP"], ms: 58, gap: 26 },
        { hold: ["HP"], ms: 58, gap: 26 },
        { hold: ["LP"], ms: 58, gap: 26 },
        { hold: ["LK"], ms: 66, gap: 28 },
        { hold: [back, "HK"], ms: 96 }
      ];
    case "hit_confirm_combo":
      return [
        { hold: ["HP"], ms: 56, gap: 22 },
        { hold: ["LP"], ms: 56, gap: 22 }
      ];
    case "sweep":
      return [{ hold: [back, "LK"], ms: 130 }];
    case "sweep_rush":
      return [
        { hold: [fwd, "RUN"], ms: 160, gap: 20 },
        { hold: [back, "LK"], ms: 130 }
      ];
    case "roundhouse":
      return [{ hold: [back, "HK"], ms: 130 }];
    case "poke_lp":
      return [{ hold: ["LP"], ms: 90 }];
    case "poke_lk":
      return [{ hold: ["LK"], ms: 100 }];
    case "throw":
      return [{ hold: [fwd, "LP"], ms: 115 }];
    case "combo":
      return [
        { hold: ["HP"], ms: 80, gap: 40 },
        { hold: ["HP"], ms: 80, gap: 40 },
        { hold: ["LK"], ms: 90, gap: 45 },
        { hold: [back, "HK"], ms: 120 }
      ];
    case "run_in_combo":
      return [
        { hold: [fwd, "RUN"], ms: 175, gap: 20 },
        { hold: ["HP"], ms: 78, gap: 38 },
        { hold: ["HP"], ms: 78, gap: 38 },
        { hold: ["LK"], ms: 88, gap: 42 },
        { hold: [back, "HK"], ms: 120 }
      ];
    case "jump_kick":
      return [
        { hold: ["UP", fwd], ms: 150 },
        { hold: [fwd, "HK"], ms: 145 }
      ];
    case "jumpkick_sweep":
      return [
        { hold: ["UP", fwd], ms: 145 },
        { hold: [fwd, "HK"], ms: 135, gap: 70 },
        { hold: [back, "LK"], ms: 130 }
      ];
    case "jump_back":
      return [{ hold: ["UP", back], ms: 195 }];
    case "projectile_bf":
      return [
        { hold: [back], ms: 60, gap: 20 },
        { hold: [fwd], ms: 60, gap: 20 },
        { hold: ["LP"], ms: 95 }
      ];
    case "projectile_df":
      return [
        { hold: ["DOWN"], ms: 58, gap: 18 },
        { hold: [fwd], ms: 58, gap: 18 },
        { hold: ["LP"], ms: 95 }
      ];
    case "fake_fireball_block":
      return [
        { hold: ["DOWN"], ms: 55, gap: 18 },
        { hold: [fwd], ms: 55, gap: 18 },
        { hold: ["LP"], ms: 90, gap: 35 },
        { hold: ["BLK"], ms: 340, gap: 25 },
        { hold: ["DOWN", "HP"], ms: 120 }
      ];
    case "teleport":
      return [
        { hold: ["DOWN"], ms: 60, gap: 20 },
        { hold: ["UP"], ms: 95 }
      ];
    case "corner_escape":
      return [
        { hold: ["BLK"], ms: 160, gap: 20 },
        { hold: ["UP", fwd], ms: 180 },
        { hold: [fwd, "HK"], ms: 130 }
      ];
    case "block":
      return [{ hold: ["BLK"], ms: 175 }];
    case "crouch_block":
      return [{ hold: ["DOWN", "BLK"], ms: 185 }];
    case "advance":
      return [{ hold: [fwd], ms: 220 }];
    case "run_in":
      return [{ hold: [fwd, "RUN"], ms: 230 }];
    case "retreat":
      return [{ hold: [back], ms: 200 }];
    case "taunt":
      return [
        { hold: ["DOWN"], ms: 70, gap: 55 },
        { hold: ["DOWN"], ms: 70 }
      ];
    default:
      return [{ hold: ["LP"], ms: 90 }];
  }
}
