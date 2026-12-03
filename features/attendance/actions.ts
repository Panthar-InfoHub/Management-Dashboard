"use server";
import { UserError } from "@/lib/errors";

// Clock in / clock out. A day ends at midnight (office time): a clock-in with
// no clock-out by then becomes a missed checkout, without hours, fixed later
// by an attendance-fix request. Clock-out sets left-early or overtime against
// office hours.
import { revalidatePath } from "next/cache";
import { getCurrentEmployee } from "@/lib/auth";
import { tracksAttendance } from "@/features/access/roles";
import type { GeoPoint } from "@/features/attendance/rules";
import { recordClockIn, recordClockOut } from "@/features/attendance/service";
import { getOfficeFor } from "@/features/attendance/queries";

function refresh() {
  revalidatePath("/");
  revalidatePath("/attendance");
  revalidatePath("/attendance/today");
}

async function requireTracked() {
  const employee = await getCurrentEmployee();
  if (!tracksAttendance(employee.role)) throw new UserError("Super Admins don't clock in.");
  return employee;
}

export async function clockInAction(input: { location?: GeoPoint | null }) {
  const employee = await requireTracked();
  const result = await recordClockIn({
    employeeId: employee.id,
    office: await getOfficeFor(employee), // no extra lookup: the signed-in employee carries officeId
    location: input.location,
  });
  if (result.success) refresh();
  return result;
}

export async function clockOutAction(input: { location?: GeoPoint | null }) {
  const employee = await requireTracked();
  try {
    const result = await recordClockOut({
      employeeId: employee.id,
      office: await getOfficeFor(employee),
      location: input.location,
    });
    refresh();
    return result;
  } catch (err) {
    if (err instanceof UserError) refresh();
    throw err;
  }
}
