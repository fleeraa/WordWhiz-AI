import { Router, type IRouter } from "express";
import healthRouter from "./health";
import wordwhizRouter from "./wordwhiz";

const router: IRouter = Router();

router.use(healthRouter);
router.use(wordwhizRouter);

export default router;
