import { Router, type IRouter } from "express";
import healthRouter from "./health";
import njEventsRouter from "./nj-events";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/nj-events", njEventsRouter);

export default router;
