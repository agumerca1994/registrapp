import axios from "axios";
import { activeAuth, activeSpace } from "./accounts";
import { features } from "./features";

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000",
});

api.interceptors.request.use(async (config) => {
  const user = activeAuth().currentUser;
  // Quien ya trae su token (los avisos de otra cuenta, lib/push.ts) no va al
  // espacio de ésta.
  const own = !config.headers.Authorization;
  if (own && features.spaces) {
    const space = activeSpace();
    if (space != null && !config.headers["X-Tood-Space"]) config.headers["X-Tood-Space"] = String(space);
  }
  if (user && own) {
    const token = await user.getIdToken();
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default api;
