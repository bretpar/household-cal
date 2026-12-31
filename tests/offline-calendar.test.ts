import { beforeEach, expect, it, vi } from "vitest";
import type { CalendarEvent } from "@/lib/family-data";
import type { WorkShift } from "@/lib/independent-caregiver";
import { connectedShifts, dropOfflineStream, offlineDays, offlineMembership, offlineRequest, privateShifts } from "@/lib/offline-calendar";

const bridge = vi.hoisted(() => ({
  offlineSession: vi.fn(async () => {}), offlineSave: vi.fn(async () => {}), offlineDrop: vi.fn(async () => {}),
}));
vi.mock("@/lib/native-calendar-cache", () => ({offlineCalendarBridge: () => bridge}));
const member = {userId:"u1", family_id:"f1", role:"owner"};
const from = new Date(2027,0,1), until = new Date(2027,0,4);
const event = (fields: Partial<CalendarEvent> = {}) => ({
  id:"e1", family_id:"f1", title:"Art", notes:"hidden", location:"secret", source_name:"Family",
  start_at:new Date(2027,0,1,9).toISOString(), end_at:new Date(2027,0,1,10).toISOString(),
  recurrence_rule:null, excluded_dates:[], participants:[], member_ids:[], ...fields,
} as CalendarEvent);
beforeEach(() => { offlineMembership(null,null); vi.clearAllMocks(); });

it("uses online recurrence, overnight and Google exception rules and omits private fields", () => {
  const days = offlineDays([{name:"Home",events:[
    event({source_name:"Google", recurrence_rule:"FREQ=DAILY", excluded_dates:["2027-01-02"]}),
    event({id:"e2", title:"Trip",end_at:new Date(2027,0,2,2).toISOString()}),
  ]}],from,until,false);
  expect(days["2027-01-01"]?.map(r=>r.source)).toEqual(["Google","Family"]);
  expect(days["2027-01-02"]?.map(r=>r.title)).toEqual(["Trip"]);
  expect(days["2027-01-03"]?.map(r=>r.title)).toEqual(["Art"]);
  expect(days["2027-01-04"]).toBeUndefined();
  expect(JSON.stringify(days)).not.toMatch(/hidden|secret|family_id|notes|location/);
});

it("projects only the caller's own connected and private shifts", () => {
  const sources = connectedShifts([{family_id:"f1",name:"Home",events:[
    event({is_my_shift:true}), event({id:"e2",is_my_shift:false}), event({id:"e3",family_id:"f2",is_my_shift:true}),
  ]}]);
  const days = offlineDays(sources,from,until,true);
  expect(days["2027-01-01"]).toEqual([expect.objectContaining({title:"Caregiver shift",source:"Home"})]);
  expect(days["2027-01-02"]).toEqual([]);
  const shifts = ["u1","u2"].map(user_id=>({...event(),user_id,client_id:"c"} as unknown as WorkShift));
  const work = offlineDays(privateShifts("u1",shifts,[],"UTC"),from,until,false);
  expect(Object.values(work).flat()).toHaveLength(1);
});

it("requires a verified generation and rejects writes after switching, logout or role loss", () => {
  expect(offlineRequest(member,"household")).toBeUndefined();
  offlineMembership(member,"household");
  expect(offlineRequest(member,"connected")).toBeUndefined();
  const save = offlineRequest(member,"household")!;
  save(from,until,"UTC","owner",()=>[]);
  expect(bridge.offlineSave).toHaveBeenCalledOnce();
  for (const next of [{...member,family_id:"f2"},{...member,userId:"u2"},{...member,role:"viewer"},null]) {
    offlineMembership(next,next ? "household" : null);
    save(from,until,"UTC","owner",()=>[]);
    expect(offlineRequest(member,"household")).toBeUndefined();
  }
  expect(bridge.offlineSave).toHaveBeenCalledOnce();
  expect(bridge.offlineSession).toHaveBeenLastCalledWith({});
});

it("retires in-flight caregiver reads when permission scope changes", () => {
  const viewer = {...member,role:"viewer"};
  offlineMembership(viewer,"connected");
  const old = offlineRequest(viewer,"connected")!;
  dropOfflineStream("connected");
  old(from,until,"UTC","old",()=>[]);
  expect(bridge.offlineSave).not.toHaveBeenCalled();
  offlineRequest(viewer,"connected")!(from,until,"UTC","new",()=>[]);
  expect(bridge.offlineSave).toHaveBeenCalledOnce();
});
