import logo from "./assets/SIANA_LOGO.png";

import { useState, useEffect, useRef, useCallback } from "react";

// ============================================================
// SECTION 1 : CONFIGURATION GLOBALE
// Modifiez ces valeurs pour pointer vers votre serveur réel.
// En production : utilisez des variables d'environnement
//   import.meta.env.VITE_WS_URL  (Vite)
//   process.env.REACT_APP_WS_URL (CRA)
// ============================================================
const CONFIG = {
  // URL du WebSocket principal (commandes + télémétrie)
  SERVER_WS_URL: "ws://172.20.208.69:8080",

  // ----------------------------------------------------------------
  // FLUX VIDÉO — Choisissez UNE des deux options ci-dessous
  // ----------------------------------------------------------------

  // OPTION A (défaut) : Flux MJPEG via balise <img>
  //   Le serveur expose un endpoint HTTP qui pousse un MJPEG continu.
  //   Compatible OpenCV (cv2.VideoCapture), FFMPEG, Raspberry Pi Camera.
  //   Usage : VIDEO_USE_WEBSOCKET = false, renseigner VIDEO_STREAM_URL.
  //   Côté serveur exemple (Python) :
  //     @app.route('/stream')
  //     def stream(): return Response(generate_frames(), mimetype='multipart/x-mixed-replace; boundary=frame')
  VIDEO_STREAM_URL: "http://172.20.213.1:8080/video",

  // OPTION B : Frames JPEG encodées en Base64 via WebSocket dédié
  //   Le serveur envoie : { "type": "VIDEO_FRAME", "data": "data:image/jpeg;base64,..." }
  //   Avantage : même protocole WS, synchronisation possible avec la télémétrie.
  //   Usage : VIDEO_USE_WEBSOCKET = true, renseigner VIDEO_WS_URL.
  VIDEO_USE_WEBSOCKET: false,
  VIDEO_WS_URL: "ws://192.168.1.100:8082",

  // Niveau de batterie initial (en %, écrasé par la télémétrie)
  INITIAL_BATTERY: 100,

  // Intervalle minimum entre deux commandes joystick (ms)
  // 50ms ≈ 20 msg/sec | 100ms ≈ 10 msg/sec
  JOYSTICK_THROTTLE_MS: 50,

  // Délai de reconnexion WebSocket automatique (ms)
  WS_RECONNECT_DELAY: 3000,
};

// ============================================================
// SECTION 2 : HOOK useWebSocket
// Gère connexion, reconnexion auto, réception télémétrie, envoi.
// ============================================================
function useWebSocket(url) {
  const wsRef = useRef(null);
  const reconnectRef = useRef(null);
  const [status, setStatus] = useState("disconnected"); // 'connected' | 'disconnected' | 'error'
  const [telemetry, setTelemetry] = useState({
    battery: CONFIG.INITIAL_BATTERY,
    robotState: "Standby",
    lastUpdate: null,
  });

  const connect = useCallback(() => {
    // Fermeture propre de l'ancienne instance
    if (wsRef.current) {
      wsRef.current.onclose = null; // Empêche la boucle de reconnexion
      wsRef.current.close();
    }

    try {
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log("[WS] Connecté :", url);
        setStatus("connected");
        clearTimeout(reconnectRef.current);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          // --- Messages de télémétrie attendus du serveur ---
          // Format : { "type": "TELEMETRY", "battery": 87, "robotState": "Moving" }
          // robotState possible : "Standby" | "Moving" | "Error" | "Charging"
          if (msg.type === "TELEMETRY") {
            setTelemetry({
              battery: typeof msg.battery === "number" ? msg.battery : CONFIG.INITIAL_BATTERY,
              robotState: msg.robotState || "Standby",
              lastUpdate: new Date().toLocaleTimeString("fr-FR"),
            });
          }

          // Frames vidéo Base64 si elles arrivent sur le WS principal
          // (désactivé par défaut — voir VideoFeed pour le WS dédié)
          // if (msg.type === "VIDEO_FRAME") { setVideoFrame(msg.data); }

        } catch {
          console.warn("[WS] Message non-JSON ignoré:", event.data);
        }
      };

      ws.onerror = () => {
        console.error("[WS] Erreur de connexion");
        setStatus("error");
      };

      ws.onclose = (e) => {
        console.warn(`[WS] Fermé (code ${e.code}). Reconnexion dans ${CONFIG.WS_RECONNECT_DELAY}ms…`);
        setStatus("disconnected");
        reconnectRef.current = setTimeout(connect, CONFIG.WS_RECONNECT_DELAY);
      };
    } catch (err) {
      console.error("[WS] Instanciation impossible:", err.message);
      setStatus("error");
      reconnectRef.current = setTimeout(connect, CONFIG.WS_RECONNECT_DELAY * 2);
    }
  }, [url]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectRef.current);
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.close();
      }
    };
  }, [connect]);

  /**
   * sendRobotCommand
   * @param {string}  type     - Identifiant de la commande (ex: "ROBOT_MOVE")
   * @param {object}  payload  - Données à envoyer (ex: { x: 0.5, y: -0.3 })
   * @param {boolean} priority - Si true : log d'alerte si WS fermé (E-Stop)
   *
   * Format JSON envoyé au serveur :
   * { "command": "ROBOT_MOVE", "timestamp": 1700000000000, "x": 0.5, "y": -0.3 }
   */
  const sendRobotCommand = useCallback((type, payload = {}, priority = false) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      if (priority) console.error("[WS][CRITIQUE] EMERGENCY_STOP impossible — WebSocket non connecté !");
      return;
    }
    const message = JSON.stringify({
      command: type,
      timestamp: Date.now(),
      ...payload,
    });
    wsRef.current.send(message);
  }, []);

  return { status, telemetry, sendRobotCommand };
}

// ============================================================
// SECTION 3 : HOOK useThrottle
// Throttle manuel (sans lodash) — limite la fréquence d'appel.
// ============================================================
function useThrottle(fn, delay) {
  const lastCalledRef = useRef(0);
  return useCallback((...args) => {
    const now = Date.now();
    if (now - lastCalledRef.current >= delay) {
      lastCalledRef.current = now;
      fn(...args);
    }
  }, [fn, delay]);
}

// ============================================================
// SECTION 4 : COMPOSANT JOYSTICK INTERACTIF
// Supporte PointerEvents (unifie mouse + touch + stylet).
// Renvoie { x, y } normalisé [-1, 1] + angle + force [0, 1].
// ============================================================
function Joystick({ label, onMove, onRelease, accentColor = null }) {
  const containerRef = useRef(null);
  const isDragging = useRef(false);
  const centerRef = useRef({ x: 0, y: 0 });
  const [knobPos, setKnobPos] = useState({ x: 0, y: 0 });
  const [active, setActive] = useState(false);

  // Rayon maximal de déplacement du knob en pixels
  const MAX_RADIUS = 27;
  // Rayon de la zone morte centrale (évite les micro-envois involontaires)
  const DEAD_ZONE = 0.08;

  const getCenter = useCallback(() => {
    if (!containerRef.current) return { x: 0, y: 0 };
    const r = containerRef.current.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, []);

  const handlePointerDown = useCallback((e) => {
    e.preventDefault();
    isDragging.current = true;
    setActive(true);
    centerRef.current = getCenter();
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [getCenter]);

  const handlePointerMove = useCallback((e) => {
    if (!isDragging.current) return;
    e.preventDefault();

    const dx = e.clientX - centerRef.current.x;
    const dy = e.clientY - centerRef.current.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const clamped = Math.min(dist, MAX_RADIUS);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;

    setKnobPos({ x: kx, y: ky });

    const normX = parseFloat((kx / MAX_RADIUS).toFixed(3));
    const normY = parseFloat((ky / MAX_RADIUS).toFixed(3));
    const force = parseFloat((clamped / MAX_RADIUS).toFixed(3));

    // Application de la zone morte
    if (Math.abs(normX) < DEAD_ZONE && Math.abs(normY) < DEAD_ZONE) return;

    onMove?.({ x: normX, y: normY, angle, force });
  }, [onMove]);

  const handlePointerUp = useCallback(() => {
    if (!isDragging.current) return;
    isDragging.current = false;
    setActive(false);
    setKnobPos({ x: 0, y: 0 });
    onRelease?.();
    onMove?.({ x: 0, y: 0, angle: 0, force: 0 });
  }, [onMove, onRelease]);

  return (
    <div className="flex flex-col items-center gap-2 select-none">
      <div
        ref={containerRef}
        className="relative flex items-center justify-center rounded-full"
        style={{
          width: 90,
          height: 90,
          touchAction: "none",
          cursor: isDragging.current ? "grabbing" : "grab",
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        {/* Anneau de base */}
        <div
          className="absolute inset-0 rounded-full transition-all duration-150"
          style={{
            border: `6px solid ${active ? "#1a1a1a" : "#3d3d3d"}`,
            background: active ? "rgba(0,0,0,0.08)" : "rgba(200,200,200,0.2)",
            boxShadow: active ? "inset 0 2px 8px rgba(0,0,0,0.2)" : "none",
          }}
        />

        {/* Arc de couleur accent (SVG) */}
        {accentColor && (
          <svg
            className="absolute inset-0 pointer-events-none"
            width="90" height="90" viewBox="0 0 90 90"
          >
            <circle
              cx="45" cy="45" r="39"
              fill="none"
              stroke={accentColor}
              strokeWidth="5"
              strokeDasharray="54 192"
              strokeDashoffset="18"
              strokeLinecap="round"
            />
          </svg>
        )}

        {/* Marqueurs de direction (N/S/E/W) discrets */}
        {[0, 90, 180, 270].map((deg) => (
          <div
            key={deg}
            className="absolute rounded-full bg-gray-400 pointer-events-none"
            style={{
              width: 3, height: 3,
              top: "50%", left: "50%",
              transformOrigin: "0 0",
              transform: `rotate(${deg}deg) translate(28px, -1.5px)`,
              opacity: 0.35,
            }}
          />
        ))}

        {/* Knob central mobile */}
        <div
          className="rounded-full z-10"
          style={{
            width: 52,
            height: 52,
            background: active
              ? "linear-gradient(135deg, #ef4444 30%, #b91c1c 100%)"
              : "linear-gradient(135deg, #f87171 50%, #ef4444 100%)",
            transform: `translate(${knobPos.x}px, ${knobPos.y}px)`,
            transition: isDragging.current
              ? "none"
              : "transform 0.18s cubic-bezier(0.34, 1.56, 0.64, 1), background 0.15s ease",
            boxShadow: active
              ? "0 6px 20px rgba(239,68,68,0.6)"
              : "0 3px 12px rgba(239,68,68,0.35)",
            cursor: "inherit",
          }}
        />

        {/* Point central de référence */}
        <div
          className="absolute rounded-full bg-black pointer-events-none"
          style={{
            width: 5, height: 5,
            top: "50%", left: "50%",
            transform: "translate(-50%, -50%)",
            opacity: 0.12,
          }}
        />
      </div>

      <span className="text-xs font-bold text-gray-500 tracking-wider uppercase">{label}</span>
    </div>
  );
}

// ============================================================
// SECTION 5 : BOUTON ARRÊT D'URGENCE
// Contourne tout throttling — envoi immédiat garanti.
// ============================================================
function EmergencyStopButton({ onPress }) {
  const [pressed, setPressed] = useState(false);

  const handleClick = useCallback(() => {
    setPressed(true);
    onPress?.();
    setTimeout(() => setPressed(false), 500);
  }, [onPress]);

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        onClick={handleClick}
        aria-label="Arrêt d'urgence"
        title="EMERGENCY STOP — Arrêt immédiat prioritaire"
        className="relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-4 focus-visible:ring-red-400 focus-visible:ring-offset-2"
        style={{
          width: 90,
          height: 90,
          background: pressed ? "#1a0000" : "#111111",
          border: `3px solid ${pressed ? "#7f1d1d" : "#2a2a2a"}`,
          transform: pressed ? "scale(0.92)" : "scale(1)",
          transition: "all 0.12s ease",
          boxShadow: pressed
            ? "0 0 28px rgba(239,68,68,0.9), inset 0 3px 6px rgba(0,0,0,0.9)"
            : "0 4px 20px rgba(0,0,0,0.5), 0 0 0 1px rgba(239,68,68,0.15)",
          cursor: "pointer",
        }}
      >
        {/* Anneau rouge (symbole arrêt) */}
        <div
          className="flex items-center justify-center rounded-full"
          style={{
            width: 60,
            height: 60,
            border: `4px solid ${pressed ? "#fca5a5" : "#ef4444"}`,
            transition: "border-color 0.12s",
          }}
        >
          {/* Barre diagonale */}
          <div
            style={{
              width: 34,
              height: 5,
              background: pressed ? "#fca5a5" : "#ef4444",
              borderRadius: 3,
              transform: "rotate(-45deg)",
              boxShadow: `0 0 ${pressed ? "12px" : "6px"} rgba(239,68,68,0.7)`,
              transition: "all 0.12s",
            }}
          />
        </div>

        {/* Halo pulsant permanent */}
        <div
          className="absolute inset-0 rounded-full animate-ping pointer-events-none"
          style={{
            border: "2px solid rgba(239,68,68,0.25)",
            animationDuration: "2.5s",
          }}
        />
      </button>

      <span
        className="text-xs font-black tracking-[0.2em] uppercase"
        style={{ color: "#ef4444" }}
      >
        E-STOP
      </span>
    </div>
  );
}

// ============================================================
// SECTION 6 : FLUX VIDÉO
// Voir CONFIG pour choisir entre MJPEG et WebSocket Base64.
// ============================================================
function VideoFeed() {
  const [wsFrame, setWsFrame] = useState(null);
  const [imgError, setImgError] = useState(false);

  // WebSocket dédié à la vidéo (OPTION B uniquement)
  useEffect(() => {
    if (!CONFIG.VIDEO_USE_WEBSOCKET) return;

    const ws = new WebSocket(CONFIG.VIDEO_WS_URL);
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        // Le serveur doit envoyer : { "type": "VIDEO_FRAME", "data": "data:image/jpeg;base64,..." }
        if (msg.type === "VIDEO_FRAME" && msg.data) setWsFrame(msg.data);
      } catch {}
    };
    ws.onerror = () => console.warn("[WS Video] Erreur de connexion flux vidéo");
    return () => ws.close();
  }, []);

  const imgSrc = CONFIG.VIDEO_USE_WEBSOCKET
    ? wsFrame
    : CONFIG.VIDEO_STREAM_URL;

  return (
    <div className="absolute inset-5 rounded overflow-hidden bg-gray-900">
      {/* Grille de visée overlay */}
      <div
        className="absolute inset-0 pointer-events-none z-10 opacity-10"
        style={{
          backgroundImage: `
            linear-gradient(rgba(255,255,255,0.6) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,0.6) 1px, transparent 1px)
          `,
          backgroundSize: "60px 60px",
        }}
      />

      {/* Flux vidéo */}
      {imgSrc && !imgError ? (
        <img
          src={imgSrc}
          alt="Flux caméra robot d'inspection"
          className="w-full h-full object-cover"
          onError={() => setImgError(true)}
          style={{ imageRendering: "auto" }}
        />
      ) : (
        /* Placeholder quand aucun flux n'est disponible (mode dev) */
        <div className="w-full h-full flex flex-col items-center justify-center gap-3">
          <div className="text-gray-600 opacity-40">
            <svg width="48" height="48" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                d="M15 10l4.553-2.069A1 1 0 0121 8.87v6.26a1 1 0 01-1.447.9L15 14M3 8a2 2 0 012-2h10a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V8z" />
            </svg>
          </div>
          <p className="text-gray-500 text-xs font-mono opacity-50 text-center px-4">
            {CONFIG.VIDEO_USE_WEBSOCKET ? CONFIG.VIDEO_WS_URL : CONFIG.VIDEO_STREAM_URL}
          </p>
          <p className="text-gray-500 text-xs opacity-40">Flux vidéo non disponible</p>
        </div>
      )}

      {/* Crosshair central */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
        <div className="relative opacity-20">
          <div className="w-6 h-px bg-white absolute" style={{ top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />
          <div className="h-6 w-px bg-white absolute" style={{ top: "50%", left: "50%", transform: "translate(-50%, -50%)" }} />
          <div className="w-5 h-5 border border-white rounded-full" />
        </div>
      </div>
    </div>
  );
}

// ============================================================
// SECTION 7 : PANNEAU DE STATUT SYSTÈME
// ============================================================
function StatusPanel({ status, telemetry }) {
  const STATUS_MAP = {
    connected:    { label: "En ligne",    color: "#22c55e", glow: true  },
    disconnected: { label: "Déconnecté", color: "#f59e0b", glow: false },
    error:        { label: "Erreur",      color: "#ef4444", glow: false },
  };
  const s = STATUS_MAP[status] || STATUS_MAP.disconnected;

  const batteryColor = telemetry.battery > 50 ? "#22c55e"
    : telemetry.battery > 20 ? "#f59e0b" : "#ef4444";

  const stateColor = { Standby: "#f59e0b", Moving: "#22c55e", Error: "#ef4444", Charging: "#3b82f6" }
    [telemetry.robotState] || "#9ca3af";

  return (
    <div className="mt-auto pt-5">
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
        <div className="text-xs font-black text-gray-400 uppercase tracking-widest mb-3">
          System Status
        </div>

        {/* Connexion WS */}
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs text-gray-500 font-medium">WebSocket</span>
          <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: s.color }}>
            <span
              className="w-2 h-2 rounded-full inline-block"
              style={{
                background: s.color,
                boxShadow: s.glow ? `0 0 6px ${s.color}` : "none",
              }}
            />
            {s.label}
          </span>
        </div>

        {/* État robot */}
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs text-gray-500 font-medium">Robot</span>
          <span className="text-xs font-bold" style={{ color: stateColor }}>
            {telemetry.robotState}
          </span>
        </div>

        {/* Batterie */}
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs text-gray-500 font-medium">Batterie</span>
          <span className="text-xs font-bold" style={{ color: batteryColor }}>
            {telemetry.battery}%
          </span>
        </div>
        <div className="w-full bg-gray-100 rounded-full h-2 mb-3 overflow-hidden">
          <div
            className="h-2 rounded-full"
            style={{
              width: `${telemetry.battery}%`,
              background: `linear-gradient(90deg, ${batteryColor}99, ${batteryColor})`,
              transition: "width 0.8s ease, background 0.5s ease",
            }}
          />
        </div>

        {/* Timestamp dernière télémétrie */}
        {telemetry.lastUpdate ? (
          <p className="text-right text-xs text-gray-300 font-mono">
            Reçu : {telemetry.lastUpdate}
          </p>
        ) : (
          <p className="text-right text-xs text-gray-300 font-mono italic">
            En attente de données…
          </p>
        )}
      </div>
    </div>
  );
}

// ============================================================
// SECTION 8 : INDICATEUR LIVE CLIGNOTANT
// ============================================================
function LiveIndicator() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const id = setInterval(() => setOn(v => !v), 700);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="flex items-center gap-2">
      <span
        className="inline-block w-2.5 h-2.5 rounded-full bg-red-500"
        style={{ opacity: on ? 1 : 0.1, transition: "opacity 0.18s ease" }}
      />
      <span className="text-xs font-black tracking-[0.3em] text-gray-800">LIVE</span>
    </div>
  );
}

// ============================================================
// SECTION 9 : COMPOSANT PRINCIPAL
// ============================================================
export default function SianaInterface() {
  const { status, telemetry, sendRobotCommand } = useWebSocket(CONFIG.SERVER_WS_URL);

  // Heure en temps réel
  const [time, setTime] = useState(() =>
    new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
  );
  useEffect(() => {
    const id = setInterval(() => {
      setTime(new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Log de debug (dernière commande envoyée)
  const [lastCmd, setLastCmd] = useState(null);

  // ----- Handlers joystick avec throttle -----
  const robotSendThrottled = useThrottle(
    useCallback((v) => {
      sendRobotCommand("ROBOT_MOVE", v);
      setLastCmd({ type: "ROBOT_MOVE", payload: v });
    }, [sendRobotCommand]),
    CONFIG.JOYSTICK_THROTTLE_MS
  );

  const armBaseSendThrottled = useThrottle(
    useCallback((v) => {
      sendRobotCommand("ARM_BASE_MOVE", v);
      setLastCmd({ type: "ARM_BASE_MOVE", payload: v });
    }, [sendRobotCommand]),
    CONFIG.JOYSTICK_THROTTLE_MS
  );

  const armCoudeSendThrottled = useThrottle(
    useCallback((v) => {
      sendRobotCommand("ARM_COUDE_MOVE", v);
      setLastCmd({ type: "ARM_COUDE_MOVE", payload: v });
    }, [sendRobotCommand]),
    CONFIG.JOYSTICK_THROTTLE_MS
  );

  // Envoi du stop lors du relâchement (sans throttle)
  const handleRelease = useCallback((commandType) => {
    sendRobotCommand(commandType + "_STOP", { x: 0, y: 0, force: 0 });
    setLastCmd({ type: commandType + "_STOP", payload: {} });
  }, [sendRobotCommand]);

  // ----- Arrêt d'urgence (SANS throttle, priorité absolue) -----
  const handleEmergencyStop = useCallback(() => {
    // Bypass complet du throttle — envoi immédiat
    sendRobotCommand("EMERGENCY_STOP", {}, true);
    setLastCmd({ type: "⚠ EMERGENCY_STOP", payload: {} });
    console.error("[E-STOP] Commande d'arrêt d'urgence envoyée !");
  }, [sendRobotCommand]);

  return (
    <div
      className="flex h-screen w-full bg-white overflow-hidden"
      style={{ fontFamily: "'DM Sans', 'Helvetica Neue', sans-serif" }}
    >
      {/* ==========================
          PANNEAU GAUCHE (≈70%)
      ========================== */}
      <div className="flex flex-col flex-1 min-w-0">

        {/* NAVBAR */}
        <nav className="flex items-center px-8 py-3 border-b border-gray-100 shrink-0">
          {/* Logo */}
          <div className="flex items-center gap-3 mr-auto">
            <div className="rounded-xl overflow-hidden bg-gray-50 p-2 border border-gray-100">
             <img
                src={logo}
                alt="SIANA Logo"
                className="object-contain"
                style={{ width: 40, height: 32 }}
              />
            </div>
            <div>
              <p className="text-sm font-black tracking-[0.12em] text-gray-900 leading-none">SIANA</p>
              <p className="text-gray-400 leading-tight mt-0.5" style={{ fontSize: 8 }}>
                Maintenance Rames à Grande Vitesse
              </p>
            </div>
          </div>

          {/* Liens */}
          <div className="flex items-center gap-10">
            {["Home", "Statistics", "Localisation"].map((link, i) => (
              <a
                key={link}
                href="#"
                className={`relative text-sm pb-1 transition-colors ${
                  i === 0
                    ? "font-black text-gray-900"
                    : "font-medium text-gray-400 hover:text-gray-700"
                }`}
              >
                {link}
                {i === 0 && (
                  <span className="absolute left-0 bottom-0 w-full h-0.5 bg-gray-900 rounded-full" />
                )}
              </a>
            ))}
          </div>

          {/* Badge connexion */}
          <div className="ml-8 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gray-100">
            <span
              className="w-2 h-2 rounded-full"
              style={{
                background: status === "connected" ? "#22c55e" : status === "error" ? "#ef4444" : "#f59e0b",
                boxShadow: status === "connected" ? "0 0 5px #22c55e" : "none",
              }}
            />
            <span className="text-xs font-semibold text-gray-500 capitalize">{status}</span>
          </div>
        </nav>

        {/* ZONE VIDÉO */}
        <div className="flex-1 flex flex-col items-center justify-center px-10 py-6">
          <div className="relative w-full" style={{ maxWidth: 700, aspectRatio: "16/9" }}>

            {/* Coins de visée (caméra) */}
            {[
              "top-0 left-0 border-t-[3.5px] border-l-[3.5px] rounded-tl",
              "top-0 right-0 border-t-[3.5px] border-r-[3.5px] rounded-tr",
              "bottom-0 left-0 border-b-[3.5px] border-l-[3.5px] rounded-bl",
              "bottom-0 right-0 border-b-[3.5px] border-r-[3.5px] rounded-br",
            ].map((cls, i) => (
              <div key={i} className={`absolute w-9 h-9 border-gray-800 z-20 ${cls}`} />
            ))}

            {/* Indicateur LIVE */}
            <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-20">
              <LiveIndicator />
            </div>

            {/* Composant flux vidéo */}
            <VideoFeed />
          </div>

          {/* Barre d'info sous le flux */}
          <div className="mt-4 w-full flex items-end justify-between" style={{ maxWidth: 700 }}>
            <p className="text-sm font-semibold text-gray-700 tracking-wide">
              Live recording : {time}
            </p>

            {/* Console de debug (désactiver en production) */}
            {lastCmd && (
              <div className="text-right">
                <p className="text-xs font-mono text-gray-400 leading-tight">
                  ▶ {lastCmd.type}
                </p>
                <p className="text-xs font-mono text-gray-300 leading-tight">
                  {JSON.stringify(lastCmd.payload)}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==========================
          PANNEAU DROIT (≈30%)
      ========================== */}
      <div
        className="flex flex-col px-6 py-5 shrink-0"
        style={{
          width: "clamp(240px, 28vw, 320px)",
          background: "linear-gradient(175deg, #f3f4f6 0%, #e9eaec 100%)",
          borderLeft: "1px solid rgba(0,0,0,0.07)",
        }}
      >
        {/* Titre */}
        <div className="text-center mb-5">
          <h2 className="text-lg font-black text-gray-900 tracking-wide">Control</h2>
          <div className="w-8 h-0.5 bg-gray-300 mx-auto mt-1.5 rounded-full" />
        </div>

        {/* Label section */}
        <p className="text-xs font-black text-gray-400 uppercase tracking-widest text-center mb-4">
          Navigation
        </p>

        {/* LIGNE 1 : Robot + E-Stop */}
        <div className="flex justify-around items-start mb-6">
          <Joystick
            label="Robot"
            accentColor="#22c55e"
            onMove={robotSendThrottled}
            onRelease={() => handleRelease("ROBOT_MOVE")}
          />
          <EmergencyStopButton onPress={handleEmergencyStop} />
        </div>

        {/* Label section */}
        <p className="text-xs font-black text-gray-400 uppercase tracking-widest text-center mb-4">
          Bras Articulé
        </p>

        {/* LIGNE 2 : Arm Base + Arm Coude */}
        <div className="flex justify-around items-start">
          <Joystick
            label="Arm Base"
            onMove={armBaseSendThrottled}
            onRelease={() => handleRelease("ARM_BASE_MOVE")}
          />
          <Joystick
            label="Arm coude"
            onMove={armCoudeSendThrottled}
            onRelease={() => handleRelease("ARM_COUDE_MOVE")}
          />
        </div>

        

        {/* Statut système */}
        <StatusPanel status={status} telemetry={telemetry} />
      </div>
    </div>
  );
}