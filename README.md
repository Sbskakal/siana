Interface de Contrôle - Robot d'Inspection SIANA

Projet : Robot d'Inspection Sous Caisse TGV 
Cadre : Prix InnovAM'26 | ENSAM-Meknès | SIANA

Application web temps réel permettant le pilotage à distance du robot d'inspection. L'interface propose un retour vidéo fluide, des joysticks virtuels et des remontées de télémétrie via WebSockets pour répondre aux exigences de sécurité et d'efficacité en fosse d'inspection.

Fonctionnalités

Flux Vidéo Temps Réel : Intégration d'un flux MJPEG (caméra IP/téléphone) avec grille de visée.
Pilotage Bidirectionnel : Joysticks tactiles pour le robot et le bras articulé.
Sécurité Critique : Bouton d'Arrêt d'Urgence (E-Stop) avec priorité absolue sur le réseau.
Télémétrie : Affichage de l'état du robot et du niveau de batterie en direct.

 Stack Technique
Frontend : React.js, Tailwind CSS
Backend (Serveur local) : Python (bibliothèque websockets)
Flux Vidéo : Flux IP Camera MJPEG

 Guide de Démarrage Rapide
Pour tester l'interface avec un PC et un smartphone sur le même réseau Wi-Fi :

1. Préparer le flux vidéo (Smartphone)
Installez et lancez une application type IP Webcam sur votre smartphone.

Démarrez le serveur vidéo depuis l'application.

Notez l'adresse IP affichée (ex: http://172.20.213.1:8080/video).

2. Configurer le projet
Ouvrez le fichier React principal et mettez à jour la constante CONFIG avec vos adresses IP locales :

JavaScript
const CONFIG = {
  SERVER_WS_URL: "ws://VOTRE_IP_PC:8080", 
  VIDEO_STREAM_URL: "http://IP_DU_TELEPHONE:8080/video", 
  // ...
};
3. Lancer le Serveur WebSocket (PC)
Ouvrez un terminal dans le dossier contenant serveur_test.py :

Bash
# Installation de la dépendance (si nécessaire)
pip install websockets

# Lancement du serveur
python serveur_test.py
Le serveur confirmera qu'il est en écoute sur le port 8080.

4. Lancer l'Application Web (PC)
Ouvrez un second terminal dans le dossier de l'application React :

Bash
# Installation des dépendances (la première fois)
npm install

# Lancement sur le réseau local
npm run dev -- --host
Le terminal affichera une URL réseau (ex: http://VOTRE_IP_PC:5173).

5. Tester
Ouvrez l'URL réseau affichée à l'étape 4 depuis votre PC ou votre Smartphone. Vous devriez voir le flux vidéo en direct, et toute manipulation des joysticks s'affichera instantanément dans le terminal de votre serveur Python !