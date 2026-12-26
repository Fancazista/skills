import { Composition, registerRoot } from "remotion";
import { calculateDynamicMetadata, defaultTimeline, DynamicVideo } from "./DynamicVideo";

registerRoot(() => (
  <Composition
    id="DynamicVideo"
    component={DynamicVideo}
    fps={defaultTimeline.fps}
    durationInFrames={defaultTimeline.totalFrames}
    width={defaultTimeline.width}
    height={defaultTimeline.height}
    defaultProps={{ timeline: defaultTimeline }}
    calculateMetadata={calculateDynamicMetadata}
  />
));
