/**
 * Quest storyline ("Spuren der Rennbahn"), tower archival placards, and
 * stage-aware NPC follow-up dialogue for Galopprennbahn Bremen (2026).
 */

export const QUEST_TITLE = 'Spuren der Rennbahn';
export const COMPLETION_TITLE = 'Archivist of Galopprennbahn Bremen';

const LANDMARK_ALIASES = {
  'bremen-2026-boulevard': 'boulevard-2026',
  'boulevard-2026': 'boulevard-2026',
};

export function canonicalLandmarkId(id) {
  return LANDMARK_ALIASES[id] || id;
}

function hasLandmark(set, id) {
  if (!set) return false;
  const canon = canonicalLandmarkId(id);
  if (set.has(id) || set.has(canon)) return true;
  if (canon === 'boulevard-2026' && set.has('bremen-2026-boulevard')) return true;
  return false;
}

export const QUEST_STAGES = [
  {
    index: 0,
    id: 'curator-briefing',
    title: 'Signals in the Tower',
    summary:
      'Meet curator Maren outside the Zielrichterturm, survey the optical deck, and operate a rear-projection console upstairs.',
    requirements: {
      met: ['maren'],
      landmarks: ['tower-optical'],
      projectorUsed: true,
    },
    objectives: [
      {
        id: 'meet-maren',
        kind: 'npc',
        targetId: 'maren',
        label: 'Speak with Maren near the Commentator Tower',
        check: (s) => s.metNpcs.has('maren'),
      },
      {
        id: 'survey-tower-optical',
        kind: 'landmark',
        targetId: 'tower-optical',
        label: 'Log the Commentator Tower Optical Deck',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'tower-optical'),
      },
      {
        id: 'use-projector',
        kind: 'projector',
        targetId: 'tower-optical',
        label: 'Operate a rear-projection desk inside the tower',
        check: (s) => Boolean(s.projectorUsed),
      },
    ],
  },
  {
    index: 1,
    id: 'timber-memory',
    title: '1907 & The Parade Ring',
    summary:
      'Walk the Zielgerade with former groundskeeper Hannes and document the 1907 timber grandstand and historic Führring.',
    requirements: {
      met: ['hannes'],
      landmarks: ['grandstand-1907', 'fuehrring'],
    },
    objectives: [
      {
        id: 'meet-hannes',
        kind: 'npc',
        targetId: 'hannes',
        label: 'Speak with Hannes along the 1907 home straight',
        check: (s) => s.metNpcs.has('hannes'),
      },
      {
        id: 'survey-grandstand',
        kind: 'landmark',
        targetId: 'grandstand-1907',
        label: 'Log the 1907 Arched Timber Grandstand',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'grandstand-1907'),
      },
      {
        id: 'survey-fuehrring',
        kind: 'landmark',
        targetId: 'fuehrring',
        label: 'Log the Historic Führring Parade Ring',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'fuehrring'),
      },
    ],
  },
  {
    index: 2,
    id: 'quiet-meadow',
    title: 'Running Thunder',
    summary:
      'Find bioacoustics researcher Dr. Tarek by the inner rail and photograph the sleeping thoroughbred across the meadow.',
    requirements: {
      met: ['tarek'],
      landmarks: ['running-thunder'],
      photoLandmarks: ['running-thunder'],
    },
    objectives: [
      {
        id: 'meet-tarek',
        kind: 'npc',
        targetId: 'tarek',
        label: 'Speak with Dr. Tarek beside the infield meadow',
        check: (s) => s.metNpcs.has('tarek'),
      },
      {
        id: 'survey-running-thunder',
        kind: 'landmark',
        targetId: 'running-thunder',
        label: 'Observe the Running Thunder Meadow',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'running-thunder'),
      },
      {
        id: 'photo-running-thunder',
        kind: 'photo',
        targetId: 'running-thunder',
        label: 'Capture a 35mm photograph of Running Thunder (C)',
        check: (s) => hasLandmark(s.photoLandmarks, 'running-thunder'),
      },
    ],
  },
  {
    index: 3,
    id: 'bremen-2026',
    title: 'Vahr Mobility & Infield',
    summary:
      'Mount a Bremen bicycle, visit Lina on Ludwig-Roselius-Allee, and meet golf coach Svenja by the Tote Pavilion.',
    requirements: {
      bikeRidden: true,
      met: ['lina', 'svenja'],
      landmarks: ['bremen-2026-boulevard', 'tote-golf'],
    },
    objectives: [
      {
        id: 'ride-bike',
        kind: 'bike',
        targetId: null,
        label: 'Ride a Bremen bicycle (E near a parked bike)',
        check: (s) => Boolean(s.bikeRidden),
      },
      {
        id: 'meet-lina',
        kind: 'npc',
        targetId: 'lina',
        label: 'Speak with Lina along Ludwig-Roselius-Allee',
        check: (s) => s.metNpcs.has('lina'),
      },
      {
        id: 'survey-boulevard',
        kind: 'landmark',
        targetId: 'bremen-2026-boulevard',
        label: 'Log Ludwig-Roselius-Allee · 2026 Bremen',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'bremen-2026-boulevard'),
      },
      {
        id: 'meet-svenja',
        kind: 'npc',
        targetId: 'svenja',
        label: 'Speak with Svenja near the Tote Pavilion',
        check: (s) => s.metNpcs.has('svenja'),
      },
      {
        id: 'survey-tote-golf',
        kind: 'landmark',
        targetId: 'tote-golf',
        label: 'Log the Tote Pavilion & Infield Golf',
        check: (s) => hasLandmark(s.discoveredLandmarks, 'tote-golf'),
      },
    ],
  },
  {
    index: 4,
    id: 'curatorial-synthesis',
    title: 'Return to Maren',
    summary:
      'Bring your Bremen field notes and 35mm contact sheet back to Maren at the Commentator Tower to close the exhibition archive.',
    requirements: {
      epilogueSeen: true,
    },
    objectives: [
      {
        id: 'return-to-maren',
        kind: 'epilogue',
        targetId: 'maren',
        label: 'Return to Maren at the Commentator Tower',
        check: (s) => Boolean(s.epilogueSeen),
      },
    ],
  },
];

export const TOWER_PLACARDS = [
  {
    id: 'tower-placard-f1',
    floorIndex: 0,
    floorLabel: 'Floor 1 · Ground Optical Deck',
    title: 'Eadweard Muybridge · Plate 626, 1887',
    subtitle: 'Animal Locomotion · Chronophotographic Sequence',
    body: [
      'Published in Philadelphia in 1887, Plate 626 breaks a thoroughbred gallop into twelve electrically shuttered frames, settling an older debate over unsupported transit in mid-stride.',
      'Projected here onto ground-floor diffusion glass, the sequence reverses the original camera array: instead of horses triggering tripwires, visitor movement along the Zielgerade sets the frames in motion.',
    ],
  },
  {
    id: 'tower-placard-f2',
    floorIndex: 1,
    floorLabel: 'Floor 2 · Historic Archive Deck',
    title: 'Alte Tribüne & Führring, 1907–2018',
    subtitle: 'Galopprennbahn Bremen-Vahr · 111 Seasons on Turf',
    body: [
      'Opened in 1907 in Bremen-Vahr, the arched white timber grandstand and gravel Führring framed more than a century of north German flat racing along a 1.8 km turf oval.',
      'Since the final meet in 2018, the 30-hectare grounds have shifted into a contested civic landscape shared by cyclists, dog-walkers, meadow birds, and a nine-hole infield golf course.',
    ],
  },
  {
    id: 'tower-placard-f3',
    floorIndex: 2,
    floorLabel: 'Floor 3 · Upper Projection Room',
    title: 'Truth Gets Stranger Through Fiction, 2026',
    subtitle: 'HfK Bremen Spatial Media Installation · DEHB01ALp0000SXw',
    body: [
      'Conceived for the former judges’ tower, three stacked rear-projection rooms run independent gallop timelines that lock together only when viewers stand still.',
      'From this upper deck, the optical apparatus looks straight across the quiet infield where Steve McQueen’s "Running Thunder" meets everyday 2026 Bremen-Vahr mobility beyond the trees.',
    ],
  },
];

/**
 * Evaluate whether a player state satisfies all objectives of a given stage.
 */
export function isStageComplete(stage, state) {
  if (!stage || !state) return false;
  return stage.objectives.every((obj) => obj.check(state));
}

/**
 * Stage 4 unlocks once Stages 0–3 are all complete OR the player has discovered
 * all 6 landmarks and captured at least 3 photos.
 */
export function isReadyForSynthesis(state) {
  if (!state) return false;
  const earlyStagesDone = QUEST_STAGES.slice(0, 4).every((st) => isStageComplete(st, state));
  if (earlyStagesDone) return true;
  const discoveredCount = state.discoveredLandmarks?.size ?? 0;
  const photoCount = Math.max(state.photosCount ?? 0, state.photoLandmarks?.size ?? 0);
  return discoveredCount >= 6 && photoCount >= 3;
}

/**
 * Returns 2–3 stage-aware follow-up lines pointing toward the active quest objective
 * (or Maren's celebratory epilogue on Stage 4 / completion), or `null` to fall back
 * to the NPC's base introduction lines.
 */
export function getNpcQuestDialogue(npcId, questCtx) {
  const quest = questCtx?.quest;
  if (!quest) return null;

  const stageIndex = quest.stageIndex ?? 0;
  const completed = Boolean(quest.completed || quest.epilogueSeen);
  const readyForSynthesis = Boolean(quest.readyForSynthesis);
  const alreadyMet =
    questCtx.alreadyMet !== undefined
      ? Boolean(questCtx.alreadyMet)
      : Boolean(questCtx.met);

  // Maren delivers the celebratory curatorial synthesis on Stage 4 or once completed
  if (npcId === 'maren' && (readyForSynthesis || stageIndex === 4 || completed)) {
    if (completed && !questCtx.completingSynthesis) {
      return [
        `Moin again, ${COMPLETION_TITLE}! Your Bremen field notes and 35mm frames are already catalogued in the tower archive.`,
        'From Muybridge’s 1887 gallop plates to the 1907 timber bays, the resting horse in the meadow, and Vahr’s 2026 cycleways — every layer of the site is now on record.',
        'Take your time on the grounds: test the upper projector desks anytime, ride the boulevard loop, or play a windy nine on the infield course.',
      ];
    }
    return [
      'You brought the whole circuit back to the tower — the 1887 optical plates, Hannes’s 1907 timber grandstand, Dr. Tarek’s quiet meadow, and 2026 Bremen-Vahr outside the gates.',
      `Consider the exhibition log officially sealed. From the HfK Bremen archive: welcome as our ${COMPLETION_TITLE}.`,
      'Your contact sheet and field notes stay in your journal (J) whenever you want to revisit the tower consoles, ride through Vahr, or linger at dusk.',
    ];
  }

  // On first encounter (outside Maren's Stage 4 synthesis), play the NPC's base intro lines
  if (!alreadyMet) return null;

  if (completed) {
    switch (npcId) {
      case 'hannes':
        return [
          `Look who made ${COMPLETION_TITLE} — Maren told me you logged every corner from the Führring to the boulevard!`,
          'Good to know the old 1907 grandstand and its turf stories are written down properly. Drop by the Zielgerade whenever you miss the smell of cedar and rain.',
        ];
      case 'tarek':
        return [
          'Your meadow frame turned out wonderfully calm — barely a blade of grass disturbed around the sleeping horse.',
          'Now that Maren has sealed the archive, the infield is yours to wander slowly whenever you want quiet wind and birdsong.',
        ];
      case 'lina':
        return [
          'Hey, Archivist! Saw you rolling out from the Rennbahn gates earlier — feels different on two wheels, doesn’t it?',
          'The red-brick cycleway along Ludwig-Roselius-Allee is clear all afternoon if you feel like another lap past Line 25.',
        ];
      case 'svenja':
        return [
          'Archive complete — congratulations! That means you finally have time for nine windy holes on the infield.',
          'Hit G whenever you want to tee off by the Tote Pavilion and test that Weser crosswind.',
        ];
      default:
        return null;
    }
  }

  const nextHint = quest.nextObjective?.label || quest.activeStage?.summary || '';

  switch (npcId) {
    case 'maren': {
      if (stageIndex === 0) {
        return [
          'Before heading down the straightaway, make sure you log the optical deck right out front and climb the rear spiral stair to test one of the projector consoles (E).',
          'Each floor also carries a wall placard with archival notes — press E beside the brass frames inside the tower.',
        ];
      }
      if (stageIndex === 1) {
        return [
          'The tower signals are calibrated. Next, head east along the Zielgerade toward the 1907 arched timber grandstand.',
          'Hannes usually patrols right out front — speak with him, log the grandstand, and inspect the oval Führring parade ring behind it.',
        ];
      }
      if (stageIndex === 2) {
        return [
          'Your grandstand and Führring notes read cleanly. Now cut across the turf toward the inner rail and look for Dr. Tarek.',
          'Approach the Running Thunder meadow quietly and press C to capture a 35mm photograph of the sleeping thoroughbred.',
        ];
      }
      if (stageIndex === 3) {
        return [
          'Only the 2026 perimeter and infield remain for the exhibition dossier. Grab a parked Bremen bicycle (E) and coast south to meet Lina on Ludwig-Roselius-Allee.',
          'Then loop back east to Svenja near the Tote Pavilion & Infield Golf — once both are logged, come straight back to me.',
        ];
      }
      return null;
    }

    case 'hannes': {
      if (stageIndex === 1) {
        return [
          'Don’t skip the oval Führring behind the timber stand — walk through the clipped boxwood hedges and log both the 1907 grandstand and the parade ring.',
          nextHint ? `Next up in your notebook: ${nextHint}.` : 'Once you’ve got both, head out toward the quiet infield meadow.',
        ];
      }
      if (stageIndex === 2) {
        return [
          'You’ve got the old timber memory down! Head across the inner rail now — Dr. Tarek is watching the black thoroughbred out in the quiet meadow.',
          'Keep your steps soft and bring your 35mm camera (C) for a clean shot.',
        ];
      }
      return [
        'Still keeping an eye on the home straight for you. Grab a bike near the entrance if you haven’t spun down to Ludwig-Roselius-Allee yet.',
        nextHint ? `If I read Maren’s checklist right, your next stop is: ${nextHint}.` : 'Check back with Maren at the tower when your dossier is full.',
      ];
    }

    case 'tarek': {
      if (stageIndex === 2) {
        return [
          'Stay gentle near the grass edge — frame the sleeping thoroughbred from within twenty-five meters and press C to expose a 35mm shot.',
          nextHint ? `Your current field step: ${nextHint}.` : 'Once you log and photograph the meadow, head south toward the Vahr boulevard.',
        ];
      }
      if (stageIndex === 3) {
        return [
          'Thank you for keeping the meadow quiet. For the contrast between parkland and city, take a bicycle south to Lina on Ludwig-Roselius-Allee and visit Svenja by the Tote Pavilion.',
          nextHint ? `Still open on your route: ${nextHint}.` : 'Maren will want to see everything once you finish the loop.',
        ];
      }
      return [
        'The horse hasn’t stirred an inch — pure afternoon stillness.',
        nextHint ? `Your notebook still points to: ${nextHint}.` : 'Head back to Maren at the Commentator Tower whenever you’re ready.',
      ];
    }

    case 'lina': {
      if (stageIndex === 3) {
        return [
          'If you haven’t taken one of the parked Bremen bikes for a spin yet, hop on with E — the red-brick cycleway feels effortless.',
          'Make sure Ludwig-Roselius-Allee is logged, then roll back east past the grandstand to meet Svenja at the Tote Pavilion.',
        ];
      }
      return [
        'Line 25 just glided past without a whisper — Vahr really is a different soundscape in 2026.',
        nextHint ? `Looks like your next stop is: ${nextHint}.` : 'Maren’s waiting back at the tower whenever you wrap up.',
      ];
    }

    case 'svenja': {
      if (stageIndex === 3) {
        return [
          'Log the Tote Pavilion & Infield Golf marker right beside the twin betting halls, and don’t forget a quick bike spin out to Lina on Ludwig-Roselius-Allee.',
          nextHint ? `Next item on your card: ${nextHint}.` : 'Once the boulevard and Tote Pavilion are checked off, bring everything back to Maren.',
        ];
      }
      return [
        'Wind’s steady off the ponds today — great conditions for a quick nine whenever you press G.',
        nextHint ? `For Maren’s archive, your next target is: ${nextHint}.` : 'Swing by the Commentator Tower to close out your field log with Maren.',
      ];
    }

    default:
      return null;
  }
}
