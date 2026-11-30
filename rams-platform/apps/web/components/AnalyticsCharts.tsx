"use client";

import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  LineChart,
  Line,
  Legend,
} from "recharts";
import type {
  BorrowingTrendPoint,
  SemesterDemand,
} from "@/lib/services/analytics";

export function AnalyticsCharts({
  semesterDemand,
  borrowingTrends,
}: {
  semesterDemand: SemesterDemand[];
  borrowingTrends: BorrowingTrendPoint[];
}) {
  return (
    <div className="grid lg:grid-cols-2 gap-8 mb-10">
      <section className="bg-white rounded-xl border p-6">
        <h2 className="text-lg font-semibold text-slate-800 mb-1">
          Borrowing Trends (6 Months)
        </h2>
        <p className="text-xs text-slate-500 mb-4">
          Monthly book issues vs. returns across campus
        </p>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={borrowingTrends}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="month" tick={{ fontSize: 12 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
              <Tooltip />
              <Legend />
              <Line
                type="monotone"
                dataKey="issued"
                name="Issued"
                stroke="#7f1d1d"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="returned"
                name="Returned"
                stroke="#0d9488"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="bg-white rounded-xl border p-6">
        <h2 className="text-lg font-semibold text-slate-800 mb-1">
          Semester-Wise Demand
        </h2>
        <p className="text-xs text-slate-500 mb-4">
          Issues and reservations grouped by semester
        </p>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={semesterDemand}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="semester" tick={{ fontSize: 12 }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
              <Tooltip />
              <Legend />
              <Bar dataKey="issues" name="Issues" fill="#7f1d1d" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="reservations"
                name="Reservations"
                fill="#d97706"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
    </div>
  );
}
