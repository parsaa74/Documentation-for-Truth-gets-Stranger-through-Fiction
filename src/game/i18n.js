/**
 * Bilingual i18n module (EN / DE) for Galopprennbahn Bremen (2026).
 * Covers UI chrome, 6 site landmarks, 5-stage quest ("Spuren der Rennbahn"),
 * 3 tower archival placards, and idiomatic North-German / Bremen NPC dialogues.
 */

export const LANG_STORAGE_KEY = 'galopprennbahn_lang_v1';
export const SUPPORTED_LANGS = ['en', 'de'];

const listeners = new Set();

function readInitialLang() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'de') return saved;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return 'en';
}

let currentLang = readInitialLang();

export function getLang() {
  return currentLang;
}

export function isGerman() {
  return currentLang === 'de';
}

export function setLang(lang) {
  const next = lang === 'de' ? 'de' : 'en';
  if (next === currentLang) return currentLang;
  currentLang = next;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    }
  } catch {
    // Ignore quota/privacy restrictions
  }
  try {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = next;
    }
  } catch {
    // Ignore non-DOM environments
  }
  for (const cb of listeners) {
    try {
      cb(next);
    } catch {
      // Isolate listener errors
    }
  }
  return currentLang;
}

export function onLangChange(cb) {
  if (typeof cb !== 'function') return () => {};
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// ============================================================================
// UI TRANSLATIONS (EN & DE)
// ============================================================================

export const UI_STRINGS = {
  en: {
    // Loading & Title Menu
    'loading.site': 'Loading Galopprennbahn Bremen',
    'loading.physics': 'Starting Rapier3D physics & Bremen telemetry',
    'scene.aria': 'Interactive 3D open world of Galopprennbahn Bremen',
    'menu.aria': 'Main menu',
    'menu.langAria': 'Language',
    'menu.start': 'Start',
    'menu.resume': 'Resume',
    'menu.options': 'Options',
    'menu.exit': 'Exit',
    'menu.navigate': 'Navigate',
    'menu.select': 'Select',
    'exit.note': 'Session paused.',
    'exit.return': 'Return to field',

    // Common buttons / states
    'common.close': 'Close',
    'common.reset': 'Reset',
    'common.on': 'On',
    'common.off': 'Off',
    'common.auto': 'Auto',
    'common.alwaysOn': 'Always on',
    'common.continue': 'Continue',

    // Options Sheet
    'options.title': 'Options',
    'options.closeAria': 'Close options',
    'options.group.experience': 'Experience',
    'options.group.atmosphere': 'Atmosphere & time',
    'options.group.graphics': 'Graphics',
    'options.group.controls': 'Controls',
    'options.group.archive': 'Archive & 3DGS',

    'options.language': 'Language',
    'options.lang.en': 'English',
    'options.lang.de': 'Deutsch',

    'options.camera': 'Camera',
    'options.camera.third': 'Third person',
    'options.camera.first': 'First person',

    'options.mode': 'Mode',
    'options.mode.pov': 'Explore grounds',
    'options.mode.golf': '9-Hole golf & range',
    'options.mode.projector': 'Inside commentator tower',
    'options.mode.aerial': 'Aerial overview',

    'options.audio': 'Ambient wind & footsteps',
    'options.audio.master': 'Master volume',
    'options.audio.ambience': 'Ambience',
    'options.audio.sfx': 'Effects',
    'options.audio.voices': 'Voices',
    'options.flashlight': 'Flashlight (F)',
    'options.touchControls': 'Touch controls',

    'options.timeSource': 'Time source',
    'options.timeSource.exhibition': 'Exhibition',
    'options.timeSource.live': 'Live Bremen',
    'options.season': 'Season',
    'options.season.auto': 'Auto',
    'options.season.exhibition': 'Exhibition (Sep)',
    'options.season.spring': 'Spring',
    'options.season.summer': 'Summer',
    'options.season.autumn': 'Autumn',
    'options.season.winter': 'Winter',
    'options.lightingPreset': 'Lighting preset',
    'options.lighting.day': 'Afternoon',
    'options.lighting.dusk': 'Dusk',
    'options.lighting.night': 'Night',
    'options.timeOfDay': 'Time of day',

    'options.weather': 'Weather',
    'options.weather.auto': 'Automatic',
    'options.weather.clear': 'Clear sky',
    'options.weather.partly_cloudy': 'Bremen breeze',
    'options.weather.golden_haze': 'Warm golden haze',
    'options.weather.bremen_overcast': 'Bremen overcast',
    'options.weather.drizzle': 'Coastal drizzle',
    'options.weather.rain_shower': 'North Sea rain',
    'options.weather.heavy_rain': 'Heavy showers',
    'options.weather.thunderstorm': 'Weser thunderstorm',
    'options.weather.mist': 'Vahr marsh mist',
    'options.weather.snow_flurry': 'Light snowfall',
    'options.weather.blizzard': 'Winter snowstorm',
    'options.dynamicWeather': 'Dynamic weather',

    'options.quality': 'Render quality',
    'options.quality.balanced': 'Balanced',
    'options.quality.high': 'High',
    'options.quality.ultra': 'Ultra',
    'options.rayTracing': 'Ray tracing (WebGPU)',
    'options.rayTracing.off': 'Off',
    'options.rayTracing.low': 'Low (Reflections & Shadows)',
    'options.rayTracing.high': 'High (Full RT + Bounce GI)',
    'options.grid': 'Tower projection grid',

    // Controls Legend
    'controls.move': 'Move',
    'controls.runJump': 'Run / Jump',
    'controls.look': 'Look',
    'controls.lookValue': 'Hover / Two-finger scroll / Arrows (L lock)',
    'controls.interact': 'Interact / Talk',
    'controls.photoJournal': 'Field photo / Journal',
    'controls.camera': 'Switch camera',
    'controls.flashlight': 'Flashlight',
    'controls.gesture': 'Gesture',
    'controls.dayNight': 'Day / Night',
    'controls.seasonWeather': 'Season / Weather',
    'controls.mapGolf': 'Map zoom / Golf',
    'controls.bicycle': 'Bicycle',
    'controls.bikeBell': 'Bike bell',
    'controls.bus25': 'BSAG Bus 25',
    'controls.bus25Value': 'E board/exit · Space STOP · X ticket · Q seat',
    'controls.projectorDesk': 'Projector desk',
    'controls.menu': 'Menu',

    // Archive & 3DGS
    'archive.topology': 'Historical topology',
    'archive.sketches': 'Map sketches',
    'archive.loadSplat': 'Load 3DGS file',
    'archive.dropHint': 'Drop a .spz, .ply, .ksplat, or .splat file to mount on the commentator tower',

    // Field Journal
    'journal.title': 'Bremen Field Journal',
    'journal.landmarks': 'Site Landmarks',
    'journal.locals': 'Bremen Locals',
    'journal.contactSheet': '35mm Contact Sheet',
    'journal.contactHint': '(Press C while exploring)',
    'journal.noPhotos': 'No field photos captured yet.',
    'journal.clear': 'Clear journal',
    'journal.summary': '{discovered} / {totalLandmarks} Landmarks · {met} / {totalNpcs} Bremen Locals',
    'journal.questBadge': 'Quest',
    'journal.archiveComplete': 'Archive Complete',
    'journal.stageProgress': 'Stage {stage} / {total}',
    'journal.status.discovered': 'Logged',
    'journal.status.undiscovered': 'Undiscovered',
    'journal.status.met': 'Met',
    'journal.status.unmet': 'Not yet met',
    'journal.status.photographed': '35mm',

    // Projector Desk
    'projector.button': 'Projector Desk',
    'projector.title': 'Muybridge Projector Desk',
    'projector.subtitle': 'Commentator Tower · 3-Floor Array',
    'projector.closeAria': 'Close projector desk',
    'projector.activeFloors': 'Active Floors',
    'projector.floorsAria': 'Projector floors',
    'projector.f1': 'F1 · Lower',
    'projector.f2': 'F2 · Middle',
    'projector.f3': 'F3 · Top',
    'projector.playbackMode': 'Playback Mode',
    'projector.modesAria': 'Projection mode',
    'projector.mode.reactive': 'Reactive',
    'projector.mode.synced': 'Synced',
    'projector.mode.freeze': 'Freeze',
    'projector.reelSpeed': 'Reel speed',
    'projector.floorDesync': 'Floor desync',
    'projector.phaseScrub': 'Phase scrub',
    'projector.calibrationGrid': 'Calibration grid',
    'projector.reset': 'Reset',

    // Placard Modal
    'placard.aria': 'Exhibition Wall Placard',
    'placard.closeAria': 'Close placard',

    // Dialogue Drawer
    'dialogue.hint': 'Continue · Esc Close',
    'dialogue.continue': 'Continue',

    // Bike & Bus & Night & Minimap HUD
    'bike.hudHint': 'Shift boost · Space drift · K bell · B dismount',
    'bike.defaultName': 'Bremen bicycle',
    'bike.label.grandstand': 'Grandstand Promenade',
    'bike.label.hotel': 'ATLANTIC Hotel Forecourt',
    'bike.label.rennplatz': 'Rennplatz Bus 25 Cycleway',
    'bus.aria': 'BSAG Line 25 Passenger Display',
    'bus.nextStop': 'Next stop',
    'bus.atStop': 'At stop',
    'bus.stopRequested': 'STOP REQUESTED',
    'bus.btnStop': 'STOP · Haltewunsch',
    'bus.btnStopMidBlock': 'STOP again: Curbside drop-off',
    'bus.btnTicket': 'Ticket · BOB',
    'bus.btnSeat': 'Seat: {seat}',
    'bus.btnAlight': 'Alight',
    'bus.btnAlightReady': 'Alight now',
    'bus.ticketUnvalidated': 'VBN Zone 100 · Unvalidated',
    'bus.ticketEinzel': 'VBN Preisstufe 1 ✓',
    'bus.ticketBob': 'VBN BOB Check-In ✓',
    'bus.eveningRule': 'After 21:00: Front door',
    'bus.betweenStopsRule': 'After 20:00: Mid-block exit',
    'night.hint': 'Press F for flashlight',
    'minimap.aria': 'Site location map',
    'minimap.title': 'Click or press M to toggle map zoom',
    'minimap.defaultLocation': 'Zielgerade · Galopprennbahn',

    // Golf HUD
    'golf.aria': 'Galopprennbahn Bremen golf controls',
    'golf.prevHoleTitle': 'Previous hole',
    'golf.nextHoleTitle': 'Next hole',
    'golf.clubPrevTitle': 'Longer club (Q)',
    'golf.clubNextTitle': 'Shorter club (E)',
    'golf.shapeAria': 'Shot shape',
    'golf.loftAria': 'Trajectory height',
    'golf.shapeStraight': 'Str',
    'golf.loftLow': 'Low',
    'golf.loftStd': 'Std',
    'golf.loftHigh': 'High',
    'golf.sweetSpotTitle': 'Pure Strike Sweet Spot',
    'golf.targetPowerTitle': 'Recommended target power',
    'golf.round': 'Round',
    'golf.nineHole': '9-Hole',
    'golf.range': 'Range',
    'golf.scout': 'Scout',
    'golf.card': 'Card',
    'golf.explore': 'Explore',
    'golf.toPin': 'To Pin',
    'golf.lie': 'Lie',
    'golf.wind': 'Wind',
    'golf.carry': 'Carry',
    'golf.total': 'Total',
    'golf.apex': 'Apex',
    'golf.speed': 'Speed',
    'golf.spin': 'Spin',
    'golf.swing': 'Swing (Space)',
    'golf.keysHint': 'A/D aim · Q/E club · Z/X shape · Tab scout · Space swing',
    'golf.cardTitle': 'Galopprennbahn Bremen · 9-Hole Card (Par 34)',
    'golf.hole': 'Hole',
    'golf.par': 'Par',
    'golf.dist': 'Dist',
    'golf.score': 'Score',

    // Interaction Prompts
    'prompt.dialogue': 'Press E / Space to continue · Esc to close',
    'prompt.dialogueLabel': 'Continue dialogue',
    'prompt.placardClose': 'Press E / Esc to close placard',
    'prompt.placardCloseLabel': 'Close archival placard',
    'prompt.doorOpen': 'Press E to open tower door',
    'prompt.doorOpenLabel': 'Open tower door',
    'prompt.doorClose': 'Press E to close tower door',
    'prompt.doorCloseLabel': 'Close tower door',
    'prompt.projectorDesk': 'Press E to operate {title}',
    'prompt.projectorDeskDefault': 'Projector Control Desk',
    'prompt.projectorDeskFloor': 'Projector Desk ({floor})',
    'prompt.placardRead': 'Press E to read placard: {title}',
    'prompt.placardReadLabel': 'Read: {title}',
    'prompt.placardDefault': 'Archival Wall Placard',
    'prompt.talkNpc': 'Press E to talk to {name} ({role})',
    'prompt.talkNpcLabel': 'Talk to {name} ({role})',
    'prompt.rideBike': 'Press E to ride {name}',
    'prompt.rideBikeLabel': 'Ride {name}',
    'prompt.boardBus': 'Press E to board BSAG Bus 25 → {dest}',
    'prompt.boardBusLabel': 'Board BSAG Bus 25 → {dest}',
    'prompt.boardBusFrontLabel': 'Board Bus 25 (Front door · After 21:00) → {dest}',
    'prompt.busWaitingLabel': 'BSAG Stop {stop} · Line 25 → {dest} ({eta})',
    'prompt.busArriving': 'arriving now',
    'prompt.landmarkLog': 'Press E to log field note: {title}',
    'prompt.landmarkLogLabel': 'Log field note: {title}',
    'prompt.landmarkPhoto': '{title} · Press C to photograph',
    'prompt.landmarkPhotoLabel': 'Photograph {title}',
    'prompt.jumpFence': 'Jump over fence',
    'prompt.spaceKey': 'Space',

    // Toasts
    'toast.questComplete': 'Quest Complete — {title}',
    'toast.questStageComplete': 'Spuren der Rennbahn: "{title}" complete',
    'toast.projectorOperated': 'Tower Rear-Projection Desk operated — logged in Field Journal',
    'toast.bikeLogged': 'Bremen Bicycle Ride logged — explore Ludwig-Roselius-Allee',
    'toast.metNpc': 'Met {name} — {role}',
    'toast.fieldNoteLogged': 'Field Note Logged ({count}/{total}): {title}',
    'toast.observedLandmark': 'Observed: {title}',
    'toast.savedPhoto': 'Saved 35mm field photo to Journal (J)',
    'toast.snapshotTitle': 'Bremen Field Snapshot',
    'toast.journalCleared': 'Field journal progress cleared',
    'toast.bikeStepOutside': 'Step outside the tower and stairs to mount a bicycle.',
    'toast.bikeMounted': 'Mounted Bremen E-Bike · {label}',
    'toast.bikeParked': 'Parked Bremen E-Bike on kickstand',
    'toast.busBoarded': 'Boarded BSAG Line 25 → {dest} · Press Space for STOP, X for VBN Ticket',
    'toast.busBoardedFront': 'Moin! After 21:00 front door boarding (Vordereinstieg) · Line 25 → {dest}',
    'toast.busAlighted': 'Alighted at BSAG {stop}',
    'toast.busStopRequested': 'WAGEN HÄLT — Stopping at next stop: {stop}',
    'toast.busMidBlockRequested': 'Evening drop-off (after 20:00) — Stopping curbside · Exit front door',
    'toast.busMovingExit': 'WAGEN HÄLT pressed — doors open at next stop: {stop}',
    'toast.busTicketStamped': 'Entwerter: VBN EinzelTicket Preisstufe 1 Bremen validated ✓',
    'toast.busTicketBob': 'VBN BOB Check-In active — best Bremen fare automatic ✓',
    'toast.busSeatChanged': 'Moved to {seat}',
    'toast.busAlightBeforeBike': 'Alight from BSAG Bus 25 at a stop before mounting a bicycle.',
    'toast.seasonChanged': 'Season: {season} · {time}',
    'toast.weatherChanged': 'Weather: {weather} · {temp}°C',
    'toast.dynamicWeatherOn': 'Dynamic seasonal weather enabled',
    'toast.dynamicWeatherOff': 'Dynamic seasonal weather paused',
    'toast.cameraBlocking': 'Camera Blocking (Z): {mode}',
    'camera.blocking.director': 'Director Auto · Spatial Blocking',
    'camera.blocking.profile': 'Side Tracking Shot · ±64°',
    'camera.blocking.lead': 'Front Lead Dolly · Reverse 3/4',
    'camera.blocking.master': 'Wide Architectural Master · 50mm',
    'camera.blocking.dolly': 'Classic 35mm Rear Dolly',
  },

  de: {
    // Loading & Title Menu
    'loading.site': 'Galopprennbahn Bremen wird geladen',
    'loading.physics': 'Rapier3D-Physik & Bremer Wetterdaten starten',
    'scene.aria': 'Interaktive 3D-Welt der Galopprennbahn Bremen',
    'menu.aria': 'Hauptmenü',
    'menu.langAria': 'Sprache',
    'menu.start': 'Starten',
    'menu.resume': 'Fortsetzen',
    'menu.options': 'Optionen',
    'menu.exit': 'Beenden',
    'menu.navigate': 'Navigieren',
    'menu.select': 'Auswählen',
    'exit.note': 'Sitzung pausiert.',
    'exit.return': 'Zurück aufs Gelände',

    // Common buttons / states
    'common.close': 'Schließen',
    'common.reset': 'Zurücksetzen',
    'common.on': 'Ein',
    'common.off': 'Aus',
    'common.auto': 'Automatisch',
    'common.alwaysOn': 'Immer ein',
    'common.continue': 'Weiter',

    // Options Sheet
    'options.title': 'Optionen',
    'options.closeAria': 'Optionen schließen',
    'options.group.experience': 'Erlebnis',
    'options.group.atmosphere': 'Atmosphäre & Zeit',
    'options.group.graphics': 'Grafik',
    'options.group.controls': 'Steuerung',
    'options.group.archive': 'Archiv & 3DGS',

    'options.language': 'Sprache',
    'options.lang.en': 'English',
    'options.lang.de': 'Deutsch',

    'options.camera': 'Kamera',
    'options.camera.third': 'Verfolgerkamera',
    'options.camera.first': 'Ego-Perspektive',

    'options.mode': 'Modus',
    'options.mode.pov': 'Gelände erkunden',
    'options.mode.golf': '9-Loch-Golf & Driving Range',
    'options.mode.projector': 'Im Zielrichterturm',
    'options.mode.aerial': 'Luftansicht',

    'options.audio': 'Wind, Schritte & Klänge',
    'options.audio.master': 'Gesamtlautstärke',
    'options.audio.ambience': 'Atmosphäre',
    'options.audio.sfx': 'Effekte',
    'options.audio.voices': 'Stimmen',
    'options.flashlight': 'Taschenlampe (F)',
    'options.touchControls': 'Touch-Steuerung',

    'options.timeSource': 'Zeitquelle',
    'options.timeSource.exhibition': 'Ausstellung',
    'options.timeSource.live': 'Live Bremen',
    'options.season': 'Jahreszeit',
    'options.season.auto': 'Auto',
    'options.season.exhibition': 'Ausstellung (Sep)',
    'options.season.spring': 'Frühling',
    'options.season.summer': 'Sommer',
    'options.season.autumn': 'Herbst',
    'options.season.winter': 'Winter',
    'options.lightingPreset': 'Tageszeit',
    'options.lighting.day': 'Nachmittag',
    'options.lighting.dusk': 'Dämmerung',
    'options.lighting.night': 'Nacht',
    'options.timeOfDay': 'Uhrzeit',

    'options.weather': 'Wetter',
    'options.weather.auto': 'Automatisch',
    'options.weather.clear': 'Klarer Himmel',
    'options.weather.partly_cloudy': 'Bremer Brise',
    'options.weather.golden_haze': 'Warmer Sonnendunst',
    'options.weather.bremen_overcast': 'Bremer Schietwetter',
    'options.weather.drizzle': 'Nieselregen',
    'options.weather.rain_shower': 'Nordsee-Regenschauer',
    'options.weather.heavy_rain': 'Starkregen',
    'options.weather.thunderstorm': 'Weser-Sturmgewitter',
    'options.weather.mist': 'Vahrer Marschnebel',
    'options.weather.snow_flurry': 'Leichter Schneefall',
    'options.weather.blizzard': 'Schneetreiben',
    'options.dynamicWeather': 'Dynamisches Wetter',

    'options.quality': 'Grafikqualität',
    'options.quality.balanced': 'Ausgewogen',
    'options.quality.high': 'Hoch',
    'options.quality.ultra': 'Ultra',
    'options.rayTracing': 'Raytracing (WebGPU)',
    'options.rayTracing.off': 'Aus',
    'options.rayTracing.low': 'Niedrig (Reflexionen & Schatten)',
    'options.rayTracing.high': 'Hoch (Voll-RT + GI)',
    'options.grid': 'Turm-Kalibrierraster',

    // Controls Legend
    'controls.move': 'Bewegen',
    'controls.runJump': 'Laufen / Springen',
    'controls.look': 'Umsehen',
    'controls.lookValue': 'Mausbewegung / Zwei-Finger-Scroll / Pfeile (L Sperre)',
    'controls.interact': 'Interagieren / Sprechen',
    'controls.photoJournal': 'Feldfoto / Tagebuch',
    'controls.camera': 'Kamera wechseln',
    'controls.flashlight': 'Taschenlampe',
    'controls.gesture': 'Geste',
    'controls.dayNight': 'Tag / Nacht',
    'controls.seasonWeather': 'Jahreszeit / Wetter',
    'controls.mapGolf': 'Kartenzoom / Golf',
    'controls.bicycle': 'Fahrrad',
    'controls.bikeBell': 'Fahrradklingel',
    'controls.bus25': 'BSAG-Linie 25',
    'controls.bus25Value': 'E Ein-/Ausstieg · Leertaste STOP · X Ticket · Q Platz',
    'controls.projectorDesk': 'Projektorpult',
    'controls.menu': 'Menü',

    // Archive & 3DGS
    'archive.topology': 'Historische Topologie',
    'archive.sketches': 'Kartenskizzen',
    'archive.loadSplat': '3DGS-Datei laden',
    'archive.dropHint': '.spz-, .ply-, .ksplat- oder .splat-Datei hier ablegen, um sie am Zielrichterturm zu laden',

    // Field Journal
    'journal.title': 'Bremer Feldtagebuch',
    'journal.landmarks': 'Orte auf dem Gelände',
    'journal.locals': 'Bremer Begegnungen',
    'journal.contactSheet': '35mm Kontaktabzug',
    'journal.contactHint': '(Beim Erkunden C drücken)',
    'journal.noPhotos': 'Noch keine Feldfotos aufgenommen.',
    'journal.clear': 'Tagebuch zurücksetzen',
    'journal.summary': '{discovered} / {totalLandmarks} Orte · {met} / {totalNpcs} Bremer Begegnungen',
    'journal.questBadge': 'Spurensuche',
    'journal.archiveComplete': 'Archiv abgeschlossen',
    'journal.stageProgress': 'Abschnitt {stage} / {total}',
    'journal.status.discovered': 'Erfasst',
    'journal.status.undiscovered': 'Unentdeckt',
    'journal.status.met': 'Getroffen',
    'journal.status.unmet': 'Noch nicht getroffen',
    'journal.status.photographed': '35mm',

    // Projector Desk
    'projector.button': 'Projektorpult',
    'projector.title': 'Muybridge-Projektorpult',
    'projector.subtitle': 'Zielrichterturm · 3-Ebenen-Anlage',
    'projector.closeAria': 'Projektorpult schließen',
    'projector.activeFloors': 'Aktive Geschosse',
    'projector.floorsAria': 'Projektorebenen',
    'projector.f1': 'F1 · Untergeschoss',
    'projector.f2': 'F2 · Mittelgeschoss',
    'projector.f3': 'F3 · Obergeschoss',
    'projector.playbackMode': 'Wiedergabemodus',
    'projector.modesAria': 'Projektionsmodus',
    'projector.mode.reactive': 'Reaktiv',
    'projector.mode.synced': 'Synchron',
    'projector.mode.freeze': 'Standbild',
    'projector.reelSpeed': 'Bandgeschwindigkeit',
    'projector.floorDesync': 'Phasenversatz',
    'projector.phaseScrub': 'Bildlauf',
    'projector.calibrationGrid': 'Kalibrierraster',
    'projector.reset': 'Zurücksetzen',

    // Placard Modal
    'placard.aria': 'Archivtafel der Ausstellung',
    'placard.closeAria': 'Archivtafel schließen',

    // Dialogue Drawer
    'dialogue.hint': 'Weiter · Esc Schließen',
    'dialogue.continue': 'Weiter',

    // Bike & Bus & Night & Minimap HUD
    'bike.hudHint': 'Shift Turbo · Leertaste Drift · K Klingel · B Absteigen',
    'bike.defaultName': 'Bremer Fahrrad',
    'bike.label.grandstand': 'Tribünenpromenade',
    'bike.label.hotel': 'ATLANTIC-Hotelvorplatz',
    'bike.label.rennplatz': 'Radweg Rennplatz · Linie 25',
    'bus.aria': 'BSAG Linie 25 Fahrgastinfo',
    'bus.nextStop': 'Nächster Halt',
    'bus.atStop': 'Aktuelle Haltestelle',
    'bus.stopRequested': 'WAGEN HÄLT',
    'bus.btnStop': 'STOP · Haltewunsch',
    'bus.btnStopMidBlock': 'Nochmal STOP: Zwischenhalt',
    'bus.btnTicket': 'Fahrschein · BOB',
    'bus.btnSeat': 'Platz: {seat}',
    'bus.btnAlight': 'Aussteigen',
    'bus.btnAlightReady': 'Jetzt aussteigen',
    'bus.ticketUnvalidated': 'VBN Zone 100 · Nicht entwertet',
    'bus.ticketEinzel': 'VBN Preisstufe 1 ✓',
    'bus.ticketBob': 'VBN BOB Check-In ✓',
    'bus.eveningRule': 'Ab 21 Uhr: Vordereinstieg',
    'bus.betweenStopsRule': 'Ab 20 Uhr: Zwischenhalt',
    'night.hint': 'F für Taschenlampe drücken',
    'minimap.aria': 'Gelände-Übersichtskarte',
    'minimap.title': 'Klicken oder M drücken für Kartenzoom',
    'minimap.defaultLocation': 'Zielgerade · Galopprennbahn',

    // Golf HUD
    'golf.aria': 'Galopprennbahn Bremen Golf-Steuerung',
    'golf.prevHoleTitle': 'Vorherige Bahn',
    'golf.nextHoleTitle': 'Nächste Bahn',
    'golf.clubPrevTitle': 'Längerer Schläger (Q)',
    'golf.clubNextTitle': 'Kürzerer Schläger (E)',
    'golf.shapeAria': 'Flugkurve',
    'golf.loftAria': 'Flughöhe',
    'golf.shapeStraight': 'Gerade',
    'golf.loftLow': 'Flach',
    'golf.loftStd': 'Normal',
    'golf.loftHigh': 'Hoch',
    'golf.sweetSpotTitle': 'Optimaler Treffpunkt',
    'golf.targetPowerTitle': 'Empfohlene Schlagstärke',
    'golf.round': 'Runde',
    'golf.nineHole': '9-Loch',
    'golf.range': 'Range',
    'golf.scout': 'Überblick',
    'golf.card': 'Scorekarte',
    'golf.explore': 'Erkunden',
    'golf.toPin': 'Zur Fahne',
    'golf.lie': 'Lage',
    'golf.wind': 'Wind',
    'golf.carry': 'Flugweite',
    'golf.total': 'Gesamt',
    'golf.apex': 'Scheitelhöhe',
    'golf.speed': 'Tempo',
    'golf.spin': 'Spin',
    'golf.swing': 'Abschlag (Leertaste)',
    'golf.keysHint': 'A/D Zielen · Q/E Schläger · Z/X Kurve · Tab Überblick · Leertaste Schlag',
    'golf.cardTitle': 'Galopprennbahn Bremen · 9-Loch-Karte (Par 34)',
    'golf.hole': 'Bahn',
    'golf.par': 'Par',
    'golf.dist': 'Dist.',
    'golf.score': 'Score',

    // Interaction Prompts
    'prompt.dialogue': 'E / Leertaste für weiter · Esc zum Schließen',
    'prompt.dialogueLabel': 'Gespräch fortsetzen',
    'prompt.placardClose': 'E / Esc zum Schließen der Archivtafel',
    'prompt.placardCloseLabel': 'Archivtafel schließen',
    'prompt.doorOpen': 'E drücken, um die Turmtür zu öffnen',
    'prompt.doorOpenLabel': 'Turmtür öffnen',
    'prompt.doorClose': 'E drücken, um die Turmtür zu schließen',
    'prompt.doorCloseLabel': 'Turmtür schließen',
    'prompt.projectorDesk': 'E drücken, um {title} zu bedienen',
    'prompt.projectorDeskDefault': 'Projektor-Steuerpult',
    'prompt.projectorDeskFloor': 'Projektorpult ({floor})',
    'prompt.placardRead': 'E drücken zum Lesen: {title}',
    'prompt.placardReadLabel': 'Lesen: {title}',
    'prompt.placardDefault': 'Archiv-Wandtafel',
    'prompt.talkNpc': 'E drücken, um mit {name} zu sprechen ({role})',
    'prompt.talkNpcLabel': 'Mit {name} sprechen ({role})',
    'prompt.rideBike': 'E drücken, um {name} zu fahren',
    'prompt.rideBikeLabel': '{name} fahren',
    'prompt.boardBus': 'E drücken, um in BSAG-Linie 25 → {dest} einzusteigen',
    'prompt.boardBusLabel': 'Bus 25 einsteigen → {dest}',
    'prompt.boardBusFrontLabel': 'Bus 25 (Vordereinstieg ab 21 Uhr) → {dest}',
    'prompt.busWaitingLabel': 'BSAG {stop} · Linie 25 → {dest} ({eta})',
    'prompt.busArriving': 'sofort',
    'prompt.landmarkLog': 'E drücken für Feldnotiz: {title}',
    'prompt.landmarkLogLabel': 'Feldnotiz eintragen: {title}',
    'prompt.landmarkPhoto': '{title} · C drücken zum Fotografieren',
    'prompt.landmarkPhotoLabel': '{title} fotografieren',
    'prompt.jumpFence': 'Über Zaun springen',
    'prompt.spaceKey': 'Leertaste',

    // Toasts
    'toast.questComplete': 'Spurensuche abgeschlossen — {title}',
    'toast.questStageComplete': 'Spuren der Rennbahn: „{title}“ abgeschlossen',
    'toast.projectorOperated': 'Rückprojektionspult im Turm bedient — im Feldtagebuch vermerkt',
    'toast.bikeLogged': 'Bremer Radtour vermerkt — erkunde die Ludwig-Roselius-Allee',
    'toast.metNpc': '{name} kennengelernt — {role}',
    'toast.fieldNoteLogged': 'Feldnotiz eingetragen ({count}/{total}): {title}',
    'toast.observedLandmark': 'Beobachtet: {title}',
    'toast.savedPhoto': '35mm-Feldfoto im Feldtagebuch (J) gespeichert',
    'toast.snapshotTitle': 'Bremer Feldaufnahme',
    'toast.journalCleared': 'Fortschritt im Feldtagebuch zurückgesetzt',
    'toast.bikeStepOutside': 'Tritt aus dem Turm und von der Treppe herunter, um aufs Fahrrad zu steigen.',
    'toast.bikeMounted': 'Aufgestiegen: Bremer E-Bike · {label}',
    'toast.bikeParked': 'Bremer E-Bike auf dem Ständer abgestellt',
    'toast.busBoarded': 'Eingestiegen: BSAG-Linie 25 → {dest} · Leertaste Haltewunsch, X Fahrschein',
    'toast.busBoardedFront': 'Moin! Ab 21 Uhr Vordereinstieg — Ticket kurz zeigen · Linie 25 → {dest}',
    'toast.busAlighted': 'Ausgestiegen: BSAG-Haltestelle {stop}',
    'toast.busStopRequested': 'WAGEN HÄLT — Nächster Halt: {stop}',
    'toast.busMidBlockRequested': 'Ausstieg zwischen Haltestellen (ab 20 Uhr) — Ausstieg vorne',
    'toast.busMovingExit': 'Haltewunsch gedrückt — Ausstieg an der nächsten Haltestelle: {stop}',
    'toast.busTicketStamped': 'Entwerter: VBN-EinzelTicket Preisstufe 1 Bremen entwertet ✓',
    'toast.busTicketBob': 'VBN BOB Check-In aktiv — automatischer Bestpreis in Bremen ✓',
    'toast.busSeatChanged': 'Sitzplatz gewechselt: {seat}',
    'toast.busAlightBeforeBike': 'Steig erst an einer Haltestelle aus der Linie 25 aus.',
    'toast.seasonChanged': 'Jahreszeit: {season} · {time}',
    'toast.weatherChanged': 'Wetter: {weather} · {temp}°C',
    'toast.dynamicWeatherOn': 'Dynamisches Saisonwetter aktiviert',
    'toast.dynamicWeatherOff': 'Dynamisches Saisonwetter pausiert',
    'toast.cameraBlocking': 'Kamera-Blocking (Z): {mode}',
    'camera.blocking.director': 'Regie-Automatik · Szenen-Blocking',
    'camera.blocking.profile': 'Seitliche Kamerafahrt · ±64°',
    'camera.blocking.lead': 'Front-Fahrt · Rückwärts-Dolly',
    'camera.blocking.master': 'Architektur-Totale · 50mm',
    'camera.blocking.dolly': 'Klassischer 35mm-Folge-Dolly',
  },
};

export function t(key, vars = null) {
  const dict = UI_STRINGS[currentLang] || UI_STRINGS.en;
  let str = dict[key];
  if (str === undefined) str = UI_STRINGS.en[key];
  if (str === undefined) return key;
  if (!vars || typeof vars !== 'object') return str;
  return str.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match
  );
}

// ============================================================================
// 6 SITE LANDMARKS (DE)
// ============================================================================

export const LANDMARKS_DE = {
  'tower-optical': {
    title: 'Optische Ebene am Zielrichterturm',
    subtitle: 'DEHB01ALp0000SXw · 3-Geschoss-Rückprojektion',
    note: 'Auf drei Rückprojektionsebenen läuft Eadweard Muybridges Galoppserie von 1887 hinter mattierter Streufolie; Schritte entlang der Zielgeraden lösen die Zeitachsen und lassen die Geschosse außer Takt geraten.',
  },
  'grandstand-1907': {
    title: 'Alte Holztribüne von 1907',
    subtitle: 'Alte Tribüne · Zielgerade',
    note: '1907 an der Zielgeraden in Bremen-Vahr errichtet. Zwölf weiß gestrichene Holzbögen und ansteigende Ränge blicken noch heute über das 1,8 Kilometer lange Rasenoval, auf dem bis 2018 Galopprennen liefen.',
  },
  'running-thunder': {
    title: 'Wiese „Running Thunder“',
    subtitle: 'Infield-Wiese · Ruhendes Vollblut',
    note: 'Ein tiefschwarzes Vollblut ruht gelassen auf der winddurchzogenen Infield-Wiese — ein stilles, lebendiges Echo auf Steve McQueens 35mm-Film „Running Thunder“ von 2007.',
  },
  fuehrring: {
    title: 'Historischer Führring',
    subtitle: 'Sattelplatz & geschnittene Buchsbaumhecken',
    note: 'Der ovale Kies-Führring hinter der Alten Tribüne, in dem die Jockeys vor dem Start aufsaßen — noch immer gerahmt von gestutzten Hecken, alten Kastanien und Birken.',
  },
  'boulevard-2026': {
    title: 'Ludwig-Roselius-Allee · Bremen 2026',
    subtitle: 'BSAG eCitaro Linie 25 · Klinker-Radweg',
    note: 'Das moderne Bremen-Vahr direkt vor den Toren: leise elektrische BSAG-Gelenkbusse der Linie 25, Lastenräder auf rotem Klinker, swb-Schnelllader und elektrische Mercedes-EQ-Modelle aus dem Werk Sebaldsbrück gleich nebenan.',
  },
  'tote-golf': {
    title: 'Totalisator-Pavillon & Infield-Golf',
    subtitle: '9-Loch Par 34 · Mittelkampsfleet-Teiche',
    note: 'Die achteckigen Zwillings-Wettpavillons säumen heute ein 30 Hektar großes Infield, das zwölf regenwassergefüllte Teiche, Hängebirken und ein windiger 9-Loch-Golfplatz zurückerobert haben.',
  },
};

// ============================================================================
// QUEST ("Spuren der Rennbahn") & TOWER ARCHIVAL PLACARDS (DE)
// ============================================================================

export const QUEST_DE = {
  title: 'Spuren der Rennbahn',
  completionTitle: 'Archivar der Galopprennbahn Bremen',
  stages: {
    'curator-briefing': {
      title: 'Signale im Turm',
      summary:
        'Triff Kuratorin Maren vor dem Zielrichterturm, erfasse die optische Ebene und bediene oben im Turm ein Rückprojektionspult.',
      objectives: {
        'meet-maren': 'Mit Maren am Zielrichterturm sprechen',
        'survey-tower-optical': 'Optische Ebene am Zielrichterturm erfassen',
        'use-projector': 'Ein Rückprojektionspult im Turm bedienen',
      },
    },
    'timber-memory': {
      title: '1907 & der Führring',
      summary:
        'Geh mit dem ehemaligen Platzwart Hannes über die Zielgerade und dokumentiere die Alte Tribüne von 1907 sowie den historischen Führring.',
      objectives: {
        'meet-hannes': 'Mit Hannes an der Zielgeraden von 1907 sprechen',
        'survey-grandstand': 'Alte Holztribüne von 1907 erfassen',
        'survey-fuehrring': 'Historischen Führring erfassen',
      },
    },
    'quiet-meadow': {
      title: 'Running Thunder',
      summary:
        'Finde den Bioakustiker Dr. Tarek am Innenrail und fotografiere das schlafende Vollblut auf der Wiese.',
      objectives: {
        'meet-tarek': 'Mit Dr. Tarek an der Infield-Wiese sprechen',
        'survey-running-thunder': 'Wiese „Running Thunder“ beobachten',
        'photo-running-thunder': 'Ein 35mm-Foto von „Running Thunder“ aufnehmen (C)',
      },
    },
    'bremen-2026': {
      title: 'Vahr-Mobilität & Infield',
      summary:
        'Steig auf ein Bremer Fahrrad, besuche Lina an der Ludwig-Roselius-Allee und triff Golftrainerin Svenja am Totalisator-Pavillon.',
      objectives: {
        'ride-bike': 'Mit einem Bremer Fahrrad fahren (E neben einem geparkten Rad)',
        'meet-lina': 'Mit Lina an der Ludwig-Roselius-Allee sprechen',
        'survey-boulevard': 'Ludwig-Roselius-Allee · Bremen 2026 erfassen',
        'meet-svenja': 'Mit Svenja am Totalisator-Pavillon sprechen',
        'survey-tote-golf': 'Totalisator-Pavillon & Infield-Golf erfassen',
      },
    },
    'curatorial-synthesis': {
      title: 'Rückkehr zu Maren',
      summary:
        'Bring deine Bremer Feldnotizen und den 35mm-Kontaktabzug zurück zu Maren am Zielrichterturm, um das Ausstellungsarchiv abzuschließen.',
      objectives: {
        'return-to-maren': 'Zu Maren am Zielrichterturm zurückkehren',
      },
    },
  },
};

export const PLACARDS_DE = {
  'tower-placard-f1': {
    floorLabel: 'Ebene 1 · Optisches Untergeschoss',
    title: 'Eadweard Muybridge · Tafel 626, 1887',
    subtitle: 'Animal Locomotion · Chronofotografische Sequenz',
    body: [
      '1887 in Philadelphia veröffentlicht, zerlegt Tafel 626 den Galopp eines Vollbluts in zwölf elektrisch ausgelöste Einzelbilder und klärt die alte Streitfrage nach der Schwebephase im vollen Lauf.',
      'Hier auf das mattierte Glas im Erdgeschoss rückprojiziert, kehrt die Anlage das historische Kameraprinzip um: Nicht mehr das Pferd löst Drähte aus, sondern deine Schritte auf der Zielgeraden setzen die Bilder in Bewegung.',
    ],
  },
  'tower-placard-f2': {
    floorLabel: 'Ebene 2 · Historisches Archivgeschoss',
    title: 'Alte Tribüne & Führring, 1907–2018',
    subtitle: 'Galopprennbahn Bremen-Vahr · 111 Saisons auf Rasen',
    body: [
      '1907 in Bremen-Vahr eröffnet, bildeten die weiß gestrichene Holztribüne und der gekieste Führring mehr als ein Jahrhundert lang den Rahmen für norddeutschen Flachrennsport auf dem 1,8 Kilometer langen Geläuf.',
      'Seit dem letzten Renntag 2018 wandelt sich das 30 Hektar große Areal zu einer umkämpften Stadtlandschaft zwischen Radfahrern, Hundespaziergängern, Wiesenvögeln und einem 9-Loch-Golfplatz im Infield.',
    ],
  },
  'tower-placard-f3': {
    floorLabel: 'Ebene 3 · Oberer Projektionsraum',
    title: 'Truth Gets Stranger Through Fiction, 2026',
    subtitle: 'HfK Bremen Rauminstallation · DEHB01ALp0000SXw',
    body: [
      'Für den ehemaligen Zielrichterturm konzipiert, spielen drei übereinanderliegende Rückprojektionsräume unabhängige Galopp-Zeitachsen, die erst dann wieder einrasten, wenn die Betrachter stillstehen.',
      'Von diesem oberen Geschoss blickt die optische Apparatur geradeaus über das ruhige Infield, wo Steve McQueens „Running Thunder“ auf den Bremer Alltag von 2026 hinter den Bäumen trifft.',
    ],
  },
};

// ============================================================================
// 5 NAMED BREMEN LOCALS — ROLES & IDIOMATIC NORTH-GERMAN DIALOGUES (DE)
// ============================================================================

export const NPC_ROLES_DE = {
  maren: 'Ausstellungskuratorin · HfK Bremen',
  hannes: 'Ehem. Platzwart · SV-Werder-Mitglied',
  lina: 'Nachbarin aus der Vahr & Bremer Radfahrerin',
  tarek: 'Bioakustiker & Stadtwiesen-Forscher',
  svenja: 'Golftrainerin im Rennbahn-Infield',
};

/**
 * Natural North-German / Bremen German base introduction dialogues for all 5 NPCs.
 * Mirrors `ctx.isNight` and `ctx.isWet` branches in `src/world/npcs.js`.
 */
export function getNpcBaseDialogueDe(npcId, ctx = {}) {
  switch (npcId) {
    case 'maren':
      return [
        ctx.isNight
          ? 'Moin! Abends zeigt der Zielrichterturm erst sein wahres Gesicht — sobald der Himmel nach der Dämmerung abfällt, strahlen alle drei Muybridge-Geschosse weit über die Zielgerade.'
          : 'Moin! Willkommen bei „Truth Gets Stranger Through Fiction“ hier auf der ehemaligen Galopprennbahn.',
        'In den drei Rückprojektionsfenstern laufen Eadweard Muybridges Galopp-Tafeln von 1887. Bleibst du stehen, frieren die Pferde ein; gehst oder sprintest du über die Zielgerade, laufen die Geschosse aus dem Takt.',
        'Steig ruhig die stählerne Wendeltreppe an der Rückseite hoch und drück E an den oberen Türen für die Projektorräume — oder mach jederzeit mit C Feldfotos für dein Tagebuch (J).',
      ];

    case 'hannes':
      return [
        'Moin! Schön, hier draußen mal wieder richtiges Grün-Weiß zu sehen — Lebenslang Grün-Weiß, selbst auf dem alten Geläuf!',
        'Zweiundzwanzig Saisons lang hab ich diese Zielgerade gemäht, bis 2018 Schluss war mit dem Galopp. Die Alte Tribüne aus Holz steht seit 1907 — riecht heute noch nach Zeder und Weser-Regen.',
        ctx.isWet
          ? 'Echtes Bremer Schietwetter heute, ne? Geh mal hinter die Alte Tribüne zum ovalen Führring — die geschnittenen Hecken stehen noch genau so, wie wir sie hinterlassen haben.'
          : 'Schau hinter der Alten Tribüne unbedingt beim ovalen Führring vorbei, oder lauf rüber zum Hotelparkplatz — die Hälfte der E-Autos da lief zwei Kilometer weiter bei Mercedes-Benz in Bremen vom Band.',
      ];

    case 'lina':
      return [
        'Moin! Ich mach grad kurz Pause vom roten Klinker-Radweg an der Ludwig-Roselius-Allee. Die halbe Vahr pendelt hier auf E-Bikes und Lastenrädern vorbei.',
        '2026 hörst du die Allee kaum noch — flüsterleise elektrische BSAG-Busse der Linie 25, E-Limousinen von Mercedes und Audi und die swb-Schnelllader hinterm ATLANTIC Hotel.',
        ctx.isNight
          ? 'Gut, dass du eine Taschenlampe (F) für die Wiesenwege dabeihast — die Straßenlaternen hören direkt am Eingangsplatz auf.'
          : 'In der Neuen Vahr streiten noch immer alle darüber, ob die Rennbahn wilder Park bleiben soll oder Wohnungen hergehören. Geh mal ins Infield und mach dir selbst ein Bild!',
      ];

    case 'tarek':
      return [
        'Ganz leise jetzt — schau mal über das Gras direkt hinter dem Innenrail. Das schwarze Vollblut liegt schon den ganzen Nachmittag ganz entspannt in Seitenlage.',
        'Es erinnert mich an Steve McQueens Film „Running Thunder“ von 2007 — ein einziger ruhiger Atemzug mitten auf einer weiten, stillen Wiese, während hinter den Bäumen die Stadt summt.',
        'Seit die Rennen vorbei sind, haben zwölf Regentümpel, Hängebirken und Wiesenvögel diese dreißig Hektar zurückerobert. Geh ruhig leise an den Wiesenrand und mach eine Feldnotiz (E oder C).',
      ];

    case 'svenja':
      return [
        'Moin! Lust, deinen Schwung mal im echten Bremer Wind zu testen? Der 9-Loch-Platz mit Par 34 schlängelt sich mitten durchs Rennbahn-Infield.',
        ctx.isWet
          ? 'Die Grüns sind heute ordentlich feucht — der Ball rollt langsamer, nimm beim Annäherungsschlag also lieber einen Schläger mehr.'
          : 'Schön feste Fairways heute! Drück jederzeit G für 9-Loch-Golf oder die überdachte Driving Range, und Tab für die Übersicht von oben.',
        'Achte auf den Seitenwind von der Weser rüber — mit Q und E wechselst du die Schläger, mit Z und X spielst du Draw oder Fade.',
      ];

    default:
      return null;
  }
}

/**
 * Stage-aware German follow-up dialogues + Maren's Archivist epilogue + post-completion lines.
 * Mirrors `getNpcQuestDialogue` in `src/game/questData.js`.
 */
export function getNpcQuestDialogueDe(npcId, questCtx) {
  const quest = questCtx?.quest;
  if (!quest) return null;

  const stageIndex = quest.stageIndex ?? 0;
  const completed = Boolean(quest.completed || quest.epilogueSeen);
  const readyForSynthesis = Boolean(quest.readyForSynthesis);
  const alreadyMet =
    questCtx.alreadyMet !== undefined
      ? Boolean(questCtx.alreadyMet)
      : Boolean(questCtx.met);

  const titleDe = QUEST_DE.completionTitle;

  // Maren delivers the celebratory curatorial synthesis on Stage 4 or once completed
  if (npcId === 'maren' && (readyForSynthesis || stageIndex === 4 || completed)) {
    if (completed && !questCtx.completingSynthesis) {
      return [
        `Moin nochmal, ${titleDe}! Deine Bremer Feldnotizen und 35mm-Aufnahmen sind längst im Turmarchiv katalogisiert.`,
        'Von Muybridges Galopp-Tafeln von 1887 über die Holzbögen von 1907 und das ruhende Pferd auf der Wiese bis zu den Radwegen der Vahr 2026 — jede Zeitschicht des Geländes ist festgehalten.',
        'Lass dir ruhig Zeit auf dem Platz: Spiel jederzeit oben an den Projektorpulten herum, dreh eine Runde über die Allee oder mach neun windige Löcher im Infield.',
      ];
    }
    return [
      'Du hast die ganze Runde zurück in den Turm gebracht — die optischen Tafeln von 1887, Hannes’ Alte Tribüne von 1907, Dr. Tareks stille Wiese und das Bremen-Vahr von 2026 vor den Toren.',
      `Damit ist das Ausstellungslogbuch offiziell besiegelt. Aus dem Archiv der HfK Bremen: Willkommen als unser ${titleDe}.`,
      'Dein Kontaktabzug und deine Feldnotizen bleiben im Tagebuch (J), wann immer du die Turmpulte wieder testen, durch die Vahr radeln oder in der Dämmerung verweilen willst.',
    ];
  }

  // On first encounter (outside Maren's Stage 4 synthesis), fall back to base intro lines
  if (!alreadyMet) return null;

  if (completed) {
    switch (npcId) {
      case 'hannes':
        return [
          `Sieh an, unser ${titleDe} — Maren hat mir erzählt, dass du jeden Winkel vom Führring bis zur Allee festgehalten hast!`,
          'Gut zu wissen, dass die Alte Tribüne von 1907 und ihre Rasengeschichten ordentlich aufgeschrieben sind. Komm gern an der Zielgeraden vorbei, wenn dir der Duft von Zeder und Regen fehlt.',
        ];
      case 'tarek':
        return [
          'Dein Foto von der Wiese ist wunderbar ruhig geworden — kaum ein Grashalm rund um das schlafende Pferd wurde gestört.',
          'Jetzt, da Maren das Archiv geschlossen hat, gehört das Infield dir für langsame Spaziergänge im Wind und Vogelgesang.',
        ];
      case 'lina':
        return [
          'Hey, Archivar! Hab dich vorhin aus den Rennbahn-Toren rollen sehen — fühlt sich auf zwei Rädern gleich ganz anders an, oder?',
          'Der rote Klinker-Radweg an der Ludwig-Roselius-Allee ist den ganzen Nachmittag frei, falls du noch eine Runde an der Linie 25 vorbei drehen willst.',
        ];
      case 'svenja':
        return [
          'Archiv komplett — herzlichen Glückwunsch! Das heißt, du hast endlich Zeit für neun windige Löcher im Infield.',
          'Drück einfach G, wann immer du am Totalisator-Pavillon abschlagen und den Weser-Seitenwind testen möchtest.',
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
          'Bevor du die Zielgerade entlanggehst, erfasse unbedingt die optische Ebene direkt hier vorn und steig die hintere Wendeltreppe hoch, um eines der Projektorpulte (E) auszuprobieren.',
          'Auf jedem Geschoss hängt außerdem eine Archivtafel — drück einfach E neben den Messingrahmen im Turm.',
        ];
      }
      if (stageIndex === 1) {
        return [
          'Die Signale im Turm sind kalibriert. Geh als Nächstes Richtung Osten über die Zielgerade zur Alten Tribüne von 1907.',
          'Hannes dreht dort meistens direkt davor seine Runde — sprich mit ihm, erfasse die Tribüne und schau dir dahinter den ovalen Führring an.',
        ];
      }
      if (stageIndex === 2) {
        return [
          'Deine Notizen zu Tribüne und Führring lesen sich großartig. Schneide jetzt quer über das Geläuf zum Innenrail und halte nach Dr. Tarek Ausschau.',
          'Nähere dich der Wiese von „Running Thunder“ ganz leise und drück C für ein 35mm-Foto des schlafenden Vollbluts.',
        ];
      }
      if (stageIndex === 3) {
        return [
          'Für das Ausstellungsdossier fehlen nur noch der Rand von 2026 und das Infield. Schnapp dir ein geparktes Bremer Fahrrad (E) und roll nach Süden zu Lina an der Ludwig-Roselius-Allee.',
          'Danach geht es im Bogen nach Osten zu Svenja am Totalisator-Pavillon & Infield-Golf — sobald beides erfasst ist, komm direkt wieder zu mir.',
        ];
      }
      return null;
    }

    case 'hannes': {
      if (stageIndex === 1) {
        return [
          'Vergiss bloß nicht den ovalen Führring hinter der Alten Tribüne — geh durch die gestutzten Buchsbaumhecken und trag sowohl die 1907er Tribüne als auch den Führring ein.',
          nextHint
            ? `Als Nächstes in deinem Tagebuch: ${nextHint}.`
            : 'Wenn du beides im Kasten hast, geh rüber Richtung stille Infield-Wiese.',
        ];
      }
      if (stageIndex === 2) {
        return [
          'Die alte Holzgeschichte hast du sauber im Kasten! Jetzt rüber übers Innenrail — Dr. Tarek beobachtet draußen auf der stillen Wiese das schwarze Vollblut.',
          'Tritt leise auf und nimm deine 35mm-Kamera (C) für ein klares Bild mit.',
        ];
      }
      return [
        'Ich behalte hier weiter die Zielgerade für dich im Blick. Schnapp dir am Eingang ein Fahrrad, falls du noch nicht runter zur Ludwig-Roselius-Allee geradelt bist.',
        nextHint
          ? `Wenn ich Marens Liste richtig lese, ist dein nächster Halt: ${nextHint}.`
          : 'Schau wieder bei Maren am Zielrichterturm vorbei, wenn dein Dossier voll ist.',
      ];
    }

    case 'tarek': {
      if (stageIndex === 2) {
        return [
          'Bleib am Wiesenrand ganz behutsam — nimm das schlafende Vollblut aus unter fünfundzwanzig Metern ins Bild und drück C für eine 35mm-Aufnahme.',
          nextHint
            ? `Dein aktueller Feldschritt: ${nextHint}.`
            : 'Sobald du die Wiese erfasst und fotografiert hast, geht es nach Süden Richtung Vahr-Allee.',
        ];
      }
      if (stageIndex === 3) {
        return [
          'Danke, dass du die Ruhe auf der Wiese bewahrt hast. Für den Kontrast zwischen Park und Stadt radle nach Süden zu Lina an der Ludwig-Roselius-Allee und besuche Svenja am Totalisator-Pavillon.',
          nextHint
            ? `Auf deiner Runde noch offen: ${nextHint}.`
            : 'Maren wird alles sehen wollen, sobald du die Schleife geschlossen hast.',
        ];
      }
      return [
        'Das Pferd hat sich keinen Zentimeter gerührt — pure Nachmittagsstille.',
        nextHint
          ? `Dein Tagebuch zeigt noch auf: ${nextHint}.`
          : 'Geh einfach wieder zurück zu Maren am Zielrichterturm, wann immer du bereit bist.',
      ];
    }

    case 'lina': {
      if (stageIndex === 3) {
        return [
          'Falls du noch keines der geparkten Bremer Räder ausprobiert hast, steig mit E auf — auf dem roten Klinker-Radweg rollt es sich wie von selbst.',
          'Achte darauf, dass die Ludwig-Roselius-Allee vermerkt ist, und roll dann östlich an der Alten Tribüne vorbei zu Svenja am Totalisator-Pavillon.',
        ];
      }
      return [
        'Die Linie 25 ist grad wieder völlig lautlos vorbeigeglitten — die Vahr klingt 2026 wirklich ganz anders.',
        nextHint
          ? `Sieht so aus, als wäre dein nächster Stopp: ${nextHint}.`
          : 'Maren wartet hinten am Zielrichterturm, sobald du fertig bist.',
      ];
    }

    case 'svenja': {
      if (stageIndex === 3) {
        return [
          'Trag direkt neben den Zwillings-Wettpavillons den Punkt Totalisator-Pavillon & Infield-Golf ein — und vergiss nicht die kleine Radtour raus zu Lina an der Ludwig-Roselius-Allee.',
          nextHint
            ? `Nächster Punkt auf deiner Karte: ${nextHint}.`
            : 'Sobald Allee und Totalisator-Pavillon abgehakt sind, bring alles zurück zu Maren.',
        ];
      }
      return [
        'Der Wind weht heute schön gleichmäßig über die Teiche — beste Bedingungen für schnelle neun Löcher, wann immer du G drückst.',
        nextHint
          ? `Für Marens Archiv ist dein nächstes Ziel: ${nextHint}.`
          : 'Schau am Zielrichterturm vorbei, um dein Feldtagebuch mit Maren abzuschließen.',
      ];
    }

    default:
      return null;
  }
}
