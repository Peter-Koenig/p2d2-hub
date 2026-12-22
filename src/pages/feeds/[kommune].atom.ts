// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /feeds/:kommune.atom?seite= – freigegebene Geodaten einer Kommune, alle Klassen
import { route } from "../../lib/editor/route";
import { feedAntwort } from "../../lib/feed";

export const GET = route((ctx, k) => feedAntwort(ctx, k, null));
