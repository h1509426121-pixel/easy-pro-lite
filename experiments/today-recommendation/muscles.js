// Prototype-only anatomical estimates; neither clinical diagnosis nor measured activation.
// Direct sets = 1; secondary mover sets = fractional coefficient, configurable in engine.
const m = {};
function family(ids, direct, indirect, joints) {
  for (const id of ids.split(' ')) m[id.includes(':') ? id : 'preset:' + id] =
    Object.freeze({ direct: Object.freeze(direct.split(' ')), indirect: Object.freeze(indirect ? indirect.split(' ') : []), joints: Object.freeze(joints.split(' ')) });
}
family('bench-press machine-chest-press dumbbell-bench-press dumbbell-incline-press smith-bench-press smith-incline push-up incline-push','chest','frontDelt triceps','shoulder elbow wrist');
family('pec-deck-fly lower-chest-fly cable-fly low-fly high-fly','chest','frontDelt','shoulder elbow');
family('chest-supported-row seated-cable-row dumbbell-row one-cable-row prone-row equipment:eq-25','lats upperBack','rearDelt biceps','shoulder elbow wrist');
family('barbell-row','lats upperBack','rearDelt biceps spinal','shoulder elbow wrist back hip');
family('lat-pulldown pull-up assisted-pull-up chin-up neutral-pull one-pulldown equipment:eq-24','lats','upperBack biceps','shoulder elbow wrist');
family('straight-pulldown scapular-pull','lats','upperBack','shoulder elbow wrist');
family('machine-reverse-fly reverse-cable db-reverse face-pull','rearDelt','upperBack','shoulder elbow');
family('dumbbell-shoulder-press barbell-overhead-press smith-press equipment:eq-11','frontDelt','sideDelt triceps','shoulder elbow wrist back');
family('cable-lateral-raise machine-lateral-raise dumbbell-lateral-raise','sideDelt','','shoulder');
family('front-cable','frontDelt','','shoulder');
family('hammer-curl dumbbell-curl barbell-curl machine-curl cable-curl rope-curl equipment:eq-33b','biceps','forearm','elbow wrist');
family('dumbbell-extension triceps-pushdown rope-extension equipment:eq-02','triceps','','shoulder elbow');
family('assisted-dip','chest triceps','frontDelt','shoulder elbow wrist');
family('leg-press equipment:eq-37 equipment:eq-38 goblet-squat smith-squat squat lunge smith-lunge','quads','gluteMax adductors','hip knee ankle back');
family('equipment:eq-26 equipment:eq-18','gluteMax','quads','hip knee back');
family('leg-extension','quads','','knee');
family('seated-leg-curl equipment:eq-41','hamstrings','','knee');
family('equipment:eq-16 bridge single-bridge kickback','gluteMax','hamstrings','hip back');
family('dumbbell-romanian-deadlift smith-romanian-deadlift deadlift','hamstrings gluteMax','spinal forearm','hip knee back wrist');
family('hip-adduction','adductors','','hip knee');
family('hip-abduction cable-abduction','gluteMed','','hip knee');
family('equipment:eq-12 smith-calf','calves','','ankle knee');
family('hanging-leg-raise hanging-knee-raise hanging-straight equipment:eq-09 lying-raise','abs','hipFlexors','hip back shoulder wrist');
family('crunch reverse-crunch cable-crunch dead-bug plank side-plank bird-dog woodchop pallof','abs','','back shoulder hip');
family('hang wrist reverse-wrist','forearm','','shoulder elbow wrist');
family('farmers-walk suitcase-carry','forearm','abs upperBack','shoulder wrist back hip knee ankle');
export const MUSCLES = Object.freeze(m);
export const MUSCLE_LABELS = Object.freeze({chest:'胸',lats:'背阔肌',upperBack:'上背',frontDelt:'肩前束',sideDelt:'肩中束',rearDelt:'肩后束',biceps:'二头',triceps:'三头',forearm:'前臂',quads:'股四头',hamstrings:'腿后侧',gluteMax:'臀大肌',gluteMed:'臀中小肌',adductors:'大腿内侧',calves:'小腿',abs:'核心',hipFlexors:'髋屈肌',spinal:'竖脊肌'});
export const JOINTS = Object.freeze(['shoulder','elbow','wrist','back','hip','knee','ankle']);
