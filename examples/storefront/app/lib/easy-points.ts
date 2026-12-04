import type { EasyPoints } from "@teamlunaris/easypoints-hydrogen/server";
import { createContext } from "react-router";

export const easyPointsContext = createContext<EasyPoints>();
