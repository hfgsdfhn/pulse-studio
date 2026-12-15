import { useCallback, useEffect, useRef, useState } from "react";
import { websocketUrl } from "../api";
import type { PulseEvent, PulseStatus, SampleMessage } from "../types";

type SocketState = "connecting" | "open" | "closed";

interface Options {
  onHello: (status: PulseStatus, events: PulseEvent[]) => void;
  onSamples: (message: SampleMessage) => void;
  onEvent: (event: PulseEvent) => void;
  onSocketState?: (state: SocketState) => void;
}

interface Subscription {
  ids: string[];
  hz: number;
  paused: boolean;
}

export function usePulseSocket(options: Options) {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const heartbeatTimer = useRef<number | null>(null);
  const subscriptionRef = useRef<Subscription>({ ids: [], hz: 20, paused: true });
  const lastMessageRef = useRef(0);
  const [state, setState] = useState<SocketState>("connecting");

  const updateState = useCallback((next: SocketState) => {
    setState(next);
    optionsRef.current.onSocketState?.(next);
  }, []);

  const send = useCallback((payload: unknown) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  const sendSubscription = useCallback(() => {
    const sub = subscriptionRef.current;
    send({ type: "subscribe", ...sub });
  }, [send]);

  const connect = useCallback(() => {
    if (
      socketRef.current &&
      (socketRef.current.readyState === WebSocket.OPEN ||
        socketRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    updateState("connecting");
    let socket: WebSocket;
    try {
      socket = new WebSocket(websocketUrl());
    } catch {
      updateState("closed");
      reconnectTimer.current = window.setTimeout(connect, 1800);
      return;
    }
    socketRef.current = socket;

    socket.onopen = () => {
      updateState("open");
      lastMessageRef.current = Date.now();
      sendSubscription();
      heartbeatTimer.current = window.setInterval(() => {
        if (Date.now() - lastMessageRef.current > 35_000) {
          socket.close();
          return;
        }
        send({ type: "ping" });
      }, 12_000);
    };

    socket.onmessage = (event) => {
      lastMessageRef.current = Date.now();
      let message: unknown;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!message || typeof message !== "object") return;
      const typed = message as { type?: string };
      if (typed.type === "hello") {
        const hello = message as { status: PulseStatus; events?: PulseEvent[] };
        optionsRef.current.onHello(hello.status, hello.events ?? []);
      } else if (typed.type === "samples") {
        optionsRef.current.onSamples(message as SampleMessage);
      } else if (typed.type === "event") {
        optionsRef.current.onEvent(message as PulseEvent);
      }
    };

    socket.onerror = () => {
      socket.close();
    };

    socket.onclose = () => {
      if (socketRef.current === socket) socketRef.current = null;
      if (heartbeatTimer.current) {
        window.clearInterval(heartbeatTimer.current);
        heartbeatTimer.current = null;
      }
      updateState("closed");
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      reconnectTimer.current = window.setTimeout(connect, 1800);
    };
  }, [send, sendSubscription, updateState]);

  useEffect(() => {
    connect();
    return () => {
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      if (heartbeatTimer.current) window.clearInterval(heartbeatTimer.current);
      reconnectTimer.current = null;
      heartbeatTimer.current = null;
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
    };
  }, [connect]);

  const subscribe = useCallback(
    (ids: string[], hz: number, paused: boolean) => {
      subscriptionRef.current = {
        ids: [...ids],
        hz,
        paused: paused || ids.length === 0,
      };
      sendSubscription();
    },
    [sendSubscription],
  );

  return {
    state,
    subscribe,
    send,
    subscription: subscriptionRef,
  };
}
