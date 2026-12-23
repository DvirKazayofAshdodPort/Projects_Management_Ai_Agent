import { requireManager } from './auth.js';
import { transaction } from './db.js';
import { AppError, invalidInput } from './errors.js';
import { assertInput, assertStage, getProject } from './projects.js';

// ההרשאה נבדקת כאן ולא רק ב-API, כדי שאף קורא לא יוכל לדלג עליה.
// השם והערוץ בהיסטוריה נלקחים מההתחברות ולא מהבקשה.
export function updateStage(db, input, { token, now, channel } = {}) {
  return transaction(db, () => {
    const manager = requireManager(db, token, { now, channel });
    assertInput(input, ['projectId', 'fromStage', 'toStage']);
    const { projectId, fromStage, toStage } = input;
    assertStage(db, fromStage);
    assertStage(db, toStage);
    if (fromStage === toStage) throw invalidInput('השלב החדש זהה לשלב הקודם');

    const project = getProject(db, projectId);
    if (project.stage !== fromStage) {
      throw new AppError('STAGE_CHANGED', 'השלב כבר השתנה', {
        currentStage: project.stage, currentStageLabel: project.stageLabel,
      });
    }
    db.prepare('UPDATE projects SET stage = ? WHERE id = ?').run(toStage, project.id);
    db.prepare(`INSERT INTO stage_history (project_id, from_stage, to_stage, changed_by, channel)
      VALUES (?, ?, ?, ?, ?)`).run(project.id, fromStage, toStage, manager.name, manager.channel);
    return getProject(db, project.id);
  });
}
