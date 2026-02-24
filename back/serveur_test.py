import asyncio
import websockets  # ✅ "websockets" et non "websocket" (websocket-client est un client, pas un serveur)
import json

async def handler(websocket):  # ✅ La signature ne prend plus "path" (déprécié depuis websockets 10+)
    print("✅ Une interface (PC ou Téléphone) s'est connectée !")

    # On envoie une fausse télémétrie pour mettre l'interface au vert
    telemetry = {"type": "TELEMETRY", "battery": 88, "robotState": "Standby"}
    await websocket.send(json.dumps(telemetry))

    try:
        async for message in websocket:
            data = json.loads(message)
            print(f"🕹️ Commande reçue : {data.get('command')} | X: {data.get('x', 0):.2f} Y: {data.get('y', 0):.2f}")

    except websockets.exceptions.ConnectionClosed:  # ✅ websockets.exceptions (et non websocket.exceptions)
        print("❌ Interface déconnectée.")

async def main():
    # ✅ websockets.serve() et non websocket.server()
    async with websockets.serve(handler, "0.0.0.0", 8080):
        print("🚀 Serveur WebSocket en écoute sur ws://0.0.0.0:8080")
        await asyncio.Future()  # Tourne à l'infini

if __name__ == "__main__":
    asyncio.run(main())