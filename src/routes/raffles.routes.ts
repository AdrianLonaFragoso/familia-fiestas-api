import {
  deliveryHistory,
  resendResult,
} from "../services/exchange-delivery.service.js";
import { Router } from "express";
import { getPrisma } from "../db/prisma.js";
import { identity, requireSuper } from "../middleware/auth.js";
import { validateBody } from "../middleware/validate.js";
import { uuidSchema } from "../schemas/common.js";
import { revisionSchema } from "../schemas/exchange.js";
import {
  manualDrawSchema,
  editManualSchema,
  requestAccessSchema,
  verifyAccessSchema,
  recoverAccessSchema,
  redeemAccessSchema,
  importParticipantsSchema,
  testMailSchema,
  publicMailActionSchema,
  resendMailSchema,
} from "../schemas/raffles.js";
import {
  raffleActor,
  requestRaffleCode,
  verifyRaffleCode,
  recoverRaffles,
  redeemRaffleAccess,
} from "../services/raffle-access.service.js";
import { raffleIp } from "../lib/raffle-access.js";
import { raffleDay } from "../services/raffle-limits.js";
import { exchangeMailConfigured } from "../services/exchange-mailer.js";
import { importRaffleParticipants } from "../services/raffle-import.service.js";
import {
  previewRaffleTest,
  sendRaffleTest,
} from "../services/raffle-mail-operations.js";
import {
  exchangeOverview,
  generateExchange,
  generateManualDraw,
  listManualDraws,
  getExchange,
  rerollExchange,
  refreshExchange,
  startExchange,
  confirmExchange,
  exchangeShareCard,
  sendNextExchange,
  retryExchangeMail,
} from "../services/exchange.service.js";
export const rafflesRouter = Router();
rafflesRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
rafflesRouter.get("/config", async (req, res) => {
  const root = identity(res)?.role === "superuser";
  const quota = root
    ? null
    : await getPrisma().raffleRateBucket.findUnique({
        where: { id: "send:" + raffleIp(req) + ":" + raffleDay() },
      });
  res.json({
    mail_configured: exchangeMailConfigured(),
    max_participants: 50,
    daily_limit: root ? null : 3,
    remaining: root ? null : Math.max(0, 3 - (quota?.count ?? 0)),
    reset_label: "El límite se renueva a medianoche, hora de Ciudad de México.",
  });
});
rafflesRouter.post(
  "/access/request",
  validateBody(requestAccessSchema),
  async (req, res) => {
    res.status(201).json(await requestRaffleCode(req.body, raffleIp(req)));
  },
);
rafflesRouter.post(
  "/access/verify",
  validateBody(verifyAccessSchema),
  async (req, res) => {
    res.json(await verifyRaffleCode(req.body.challenge_id, req.body.code));
  },
);
rafflesRouter.post(
  "/access/recover",
  validateBody(recoverAccessSchema),
  async (req, res) => {
    res.json(await recoverRaffles(req.body.email, raffleIp(req)));
  },
);
rafflesRouter.post(
  "/access/redeem",
  validateBody(redeemAccessSchema),
  async (req, res) => {
    res.json(await redeemRaffleAccess(req.body.token));
  },
);
rafflesRouter.get("/session", async (req, res) => {
  const a = await raffleActor(req, res);
  res.json({
    role: a.kind,
    name: a.name,
    ...(a.kind === "organizer" ? { email: a.email } : {}),
  });
});
rafflesRouter.post(
  "/import",
  validateBody(importParticipantsSchema),
  async (req, res) => {
    res.json(importRaffleParticipants(req.body.text));
  },
);
rafflesRouter.post(
  "/mail-tests/preview",
  validateBody(testMailSchema),
  async (req, res) => {
    res.json(previewRaffleTest(req.body));
  },
);
rafflesRouter.post(
  "/mail-tests",
  validateBody(testMailSchema),
  async (req, res) => {
    res.json(await sendRaffleTest(req.body, await raffleActor(req, res)));
  },
);
rafflesRouter.get("/events/:eventId", requireSuper, async (req, res) => {
  res.json(await exchangeOverview(uuidSchema.parse(req.params.eventId)));
});
rafflesRouter.post(
  "/events/:eventId/draw",
  requireSuper,
  validateBody(revisionSchema),
  async (req, res) => {
    res
      .status(201)
      .json(
        await generateExchange(
          uuidSchema.parse(req.params.eventId),
          req.body.revision,
          identity(res).name,
          await raffleActor(req, res),
        ),
      );
  },
);
rafflesRouter.get("/draws", async (req, res) => {
  res.json(await listManualDraws(await raffleActor(req, res)));
});
rafflesRouter.post(
  "/draws",
  validateBody(manualDrawSchema),
  async (req, res) => {
    res
      .status(201)
      .json(await generateManualDraw(req.body, await raffleActor(req, res)));
  },
);
rafflesRouter.get("/draws/:id", async (req, res) => {
  res.json(
    await getExchange(
      uuidSchema.parse(req.params.id),
      await raffleActor(req, res),
    ),
  );
});
rafflesRouter.patch(
  "/draws/:id",
  validateBody(editManualSchema),
  async (req, res) => {
    res.json(
      await generateManualDraw(
        req.body.data,
        await raffleActor(req, res),
        uuidSchema.parse(req.params.id),
        req.body.revision,
      ),
    );
  },
);
rafflesRouter.post(
  "/draws/:id/reroll",
  validateBody(revisionSchema),
  async (req, res) => {
    res.json(
      await rerollExchange(
        uuidSchema.parse(req.params.id),
        req.body.revision,
        await raffleActor(req, res),
      ),
    );
  },
);
rafflesRouter.post(
  "/draws/:id/refresh",
  validateBody(revisionSchema),
  async (req, res) => {
    res.json(
      await refreshExchange(
        uuidSchema.parse(req.params.id),
        req.body.revision,
        await raffleActor(req, res),
      ),
    );
  },
);
rafflesRouter.post(
  "/draws/:id/confirm",
  validateBody(revisionSchema),
  async (req, res) => {
    res.json(
      await confirmExchange(
        uuidSchema.parse(req.params.id),
        req.body.revision,
        await raffleActor(req, res),
      ),
    );
  },
);
rafflesRouter.get("/draws/:id/cards/:assignmentId", async (req, res) => {
  res.json(
    await exchangeShareCard(
      uuidSchema.parse(req.params.id),
      uuidSchema.parse(req.params.assignmentId),
      await raffleActor(req, res),
    ),
  );
});
rafflesRouter.post(
  "/draws/:id/start",
  validateBody(revisionSchema),
  async (req, res) => {
    res.json(
      await startExchange(
        uuidSchema.parse(req.params.id),
        req.body.revision,
        await raffleActor(req, res),
      ),
    );
  },
);
rafflesRouter.post("/draws/:id/send-next", async (req, res) => {
  res.json(
    await sendNextExchange(
      uuidSchema.parse(req.params.id),
      await raffleActor(req, res),
    ),
  );
});
rafflesRouter.post(
  "/draws/:id/mail/:assignmentId",
  validateBody(publicMailActionSchema),
  async (req, res) => {
    res.json(
      await retryExchangeMail(
        uuidSchema.parse(req.params.id),
        uuidSchema.parse(req.params.assignmentId),
        req.body.action,
        await raffleActor(req, res),
        req.body.request_id,
      ),
    );
  },
);

rafflesRouter.get("/draws/:id/mail/:assignmentId/history", async (req, res) => {
  res.json(
    await deliveryHistory(
      uuidSchema.parse(req.params.id),
      uuidSchema.parse(req.params.assignmentId),
      await raffleActor(req, res),
    ),
  );
});
rafflesRouter.post(
  "/draws/:id/mail/:assignmentId/resend",
  validateBody(resendMailSchema),
  async (req, res) => {
    res.json(
      await resendResult(
        uuidSchema.parse(req.params.id),
        uuidSchema.parse(req.params.assignmentId),
        req.body,
        await raffleActor(req, res),
      ),
    );
  },
);
