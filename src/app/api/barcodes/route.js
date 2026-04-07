import { NextResponse } from 'next/server';
import { supabase } from '../../../lib/supabase';

// GET - 获取条码记录
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const action = searchParams.get('action');
    const date = searchParams.get('date');
    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');
    const limit = searchParams.get('limit');

    switch (action) {
      // 在第15-30行，修改 today-count 的时间处理
      case 'today-count':
        // 明确使用洛杉矶时区获取当前日期
        const now = new Date();
        const losAngelesTimeString = now.toLocaleString("en-US", {
          timeZone: "America/Los_Angeles",
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        });
        
        // 从洛杉矶时间字符串中提取日期部分
        const losAngelesDate = new Date(now.toLocaleString("en-US", {timeZone: "America/Los_Angeles"}));
        const year = losAngelesDate.getFullYear();
        const month = String(losAngelesDate.getMonth() + 1).padStart(2, '0');
        const day = String(losAngelesDate.getDate()).padStart(2, '0');
        const todayStr = `${year}-${month}-${day}`;     
        
        // console.log('todayStr:', todayStr);
        // console.log('洛杉矶时间:', losAngelesTimeString);
        // console.log('UTC时间:', now.toISOString());
        
        // 计算明天的开始时间
        const tomorrow = new Date(losAngelesDate);
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowYear = tomorrow.getFullYear();
        const tomorrowMonth = String(tomorrow.getMonth() + 1).padStart(2, '0');
        const tomorrowDay = String(tomorrow.getDate()).padStart(2, '0');
        const tomorrowStr = `${tomorrowYear}-${tomorrowMonth}-${tomorrowDay}`;
  
        // 查询当天的数据
        const { count: todayCount, error: todayError } = await supabase
          .from('barcode_scans')
          .select('*', { count: 'exact', head: true })
          .gte('status_4_time', `${todayStr}T00:00:00`)
          .lt('status_4_time', `${tomorrowStr}T00:00:00`)
          .eq('status_4_stored', true);

        // console.log('todayCount:', todayCount);
        // console.log('tomorrowStr:', tomorrowStr);
        // console.log('now:', todayStr);
  
        if (todayError) {
          console.error('Error fetching today count:', todayError);
          return NextResponse.json({ error: 'Failed to fetch today count' }, { status: 500 });
        }
        return NextResponse.json({ count: todayCount || 0 });
      
      // 在第39-55行，修改 today-list 的时间处理
      case 'today-list':
        // 使用洛杉矶时区获取当前日期
        const nowForList = new Date();
        const losAngelesTimeForList = new Date(nowForList.toLocaleString("en-US", {timeZone: "America/Los_Angeles"}));
        const yearForList = losAngelesTimeForList.getFullYear();
        const monthForList = String(losAngelesTimeForList.getMonth() + 1).padStart(2, '0');
        const dayForList = String(losAngelesTimeForList.getDate()).padStart(2, '0');
        const todayStrForList = `${yearForList}-${monthForList}-${dayForList}`;
        
        const { data: todayBarcodes, error: todayListError } = await supabase
          .from('barcode_scans')
          .select('id, barcode_data, created_at, last_scan_time, device_port, current_status')
          .gte('created_at', `${todayStrForList}T00:00:00`)
          .lte('created_at', `${todayStrForList}T23:59:59.999`)
          .order('last_scan_time', { ascending: false });
        
        if (todayListError) {
          console.error('Error fetching today list:', todayListError);
          return NextResponse.json({ error: 'Failed to fetch today list' }, { status: 500 });
        }
        
        // 转换字段名以保持兼容性
        const formattedTodayBarcodes = todayBarcodes?.map(barcode => ({
          id: barcode.id,
          barcode: barcode.barcode_data,
          scannedAt: barcode.last_scan_time || barcode.created_at,
          device_port: barcode.device_port,
          status: barcode.current_status
        })) || [];
        
        return NextResponse.json(formattedTodayBarcodes);

      case 'highest-record':
        try {
          // 修改查询：只获取已入库的记录 (status_4_stored = true)
          const { data: allBarcodes, error: fallbackError } = await supabase
            .from('barcode_scans')
            .select('status_4_time')
            .eq('status_4_stored', true)
            .not('status_4_time', 'is', null); // 确保 status_4_time 不为空
          
          if (fallbackError) {
            console.error('Fallback query failed:', fallbackError);
            return NextResponse.json({ count: 0, date: '' });
          }
          
          // Group by date and count
          const dateGroups = {};
          allBarcodes.forEach(barcode => {
            // 使用洛杉矶时区处理日期
            const date = new Date(barcode.status_4_time).toLocaleDateString('en-CA', {
              timeZone: 'America/Los_Angeles'
            });
            dateGroups[date] = (dateGroups[date] || 0) + 1;
          });
          
          // Find highest count
          let maxCount = 0;
          let maxDate = '';
          Object.entries(dateGroups).forEach(([date, count]) => {
            if (count > maxCount) {
              maxCount = count;
              maxDate = date;
            }
          });

          console.log('maxDate:', maxDate);
          console.log('maxCount:', maxCount);
          return NextResponse.json({ count: maxCount, date: maxDate });
        } catch (error) {
          console.error('Error in highest-record:', error);
          return NextResponse.json({ count: 0, date: '' });
        }

      case 'date-count':
        if (!date) {
          return NextResponse.json({ error: 'Date parameter required' }, { status: 400 });
        }
        
        // 计算洛杉矶时区的日期范围
        const startOfDay = `${date}T00:00:00`;
        const endOfDay = `${date}T23:59:59.999`;
        
        const { count: dateCount, error: dateError } = await supabase
          .from('barcode_scans')
          .select('*', { count: 'exact', head: true })
          .gte('status_4_time', startOfDay)
          .lte('status_4_time', endOfDay)
          .eq('status_4_stored', true); // 只统计已入库的记录
        
        if (dateError) {
          console.error('Error fetching date count:', dateError);
          return NextResponse.json({ error: 'Failed to fetch date count' }, { status: 500 });
        }
        return NextResponse.json({ count: dateCount || 0 });

      case 'range-count':
        if (!startDate || !endDate) {
          return NextResponse.json({ error: 'Start and end date parameters required' }, { status: 400 });
        }
        const { count: rangeCount, error: rangeError } = await supabase
          .from('barcode_scans')
          .select('*', { count: 'exact', head: true })
          .gte('status_4_time', `${startDate}T00:00:00`)
          .lte('status_4_time', `${endDate}T23:59:59.999`)
          .eq('status_4_stored', true); // 只统计已入库的记录
        
        if (rangeError) {
          console.error('Error fetching range count:', rangeError);
          return NextResponse.json({ error: 'Failed to fetch range count' }, { status: 500 });
        }
        return NextResponse.json({ count: rangeCount || 0 });

      case 'recent':
        const recentLimit = limit ? parseInt(limit) : 10;
        const { data: recentBarcodes, error: recentError } = await supabase
          .from('barcode_scans')
          .select('id, barcode_data, created_at, last_scan_time, current_status')
          .order('last_scan_time', { ascending: false })
          .limit(recentLimit);
        
        if (recentError) {
          console.error('Error fetching recent barcodes:', recentError);
          return NextResponse.json({ error: 'Failed to fetch recent barcodes' }, { status: 500 });
        }
        
        // 转换字段名以保持兼容性
        const formattedBarcodes = recentBarcodes?.map(barcode => ({
          id: barcode.id,
          barcode: barcode.barcode_data,
          scannedAt: barcode.last_scan_time || barcode.created_at,
          status: barcode.current_status
        })) || [];
        
        return NextResponse.json(formattedBarcodes);

      default:
        const defaultLimit = limit ? parseInt(limit) : 50;
        const { data: allBarcodes, error: allError } = await supabase
          .from('barcode_scans')
          .select('*')
          .order('last_scan_time', { ascending: false })
          .limit(defaultLimit);
        
        if (allError) {
          console.error('Error fetching all barcodes:', allError);
          return NextResponse.json({ error: 'Failed to fetch barcodes' }, { status: 500 });
        }
        
        // 转换字段名以保持兼容性
        const formattedAllBarcodes = allBarcodes?.map(barcode => ({
          id: barcode.id,
          barcode: barcode.barcode_data,
          scannedAt: barcode.last_scan_time || barcode.created_at,
          device_port: barcode.device_port,
          status: barcode.current_status
        })) || [];
        
        return NextResponse.json(formattedAllBarcodes);
    }
  } catch (error) {
    console.error('Error fetching barcodes:', error);
    return NextResponse.json({ error: 'Failed to fetch barcodes' }, { status: 500 });
  }
}

// POST - 添加新条码
export async function POST(request) {
  const startTime = Date.now();
  const requestId = Math.random().toString(36).substring(7);
  
  try {
    const { barcode, device_id, status } = await request.json();

    // Enhanced logging for request tracking
    console.log('Barcode POST request started:', {
      requestId,
      barcode,
      device_id,
      status,
      timestamp: new Date().toISOString(),
      userAgent: request.headers.get('user-agent')
    });

    // 验证条码格式
    if (!barcode || barcode.length < 1 || barcode.length > 100) {
      console.warn('Invalid barcode format:', {
        requestId,
        barcode,
        length: barcode?.length,
        timestamp: new Date().toISOString()
      });
      return NextResponse.json({ 
        error: 'Invalid barcode format. Must be 1-100 characters.' 
      }, { status: 400 });
    }

    const selectedStatus = status || '已切割'; // 默认状态

    // Use the new transaction-based RPC function
    const { data: result, error: rpcError } = await supabase
      .rpc('insert_barcode_with_transaction', {
        p_barcode_data: barcode,
        p_device_port: device_id || null,
        p_status: selectedStatus
      });

    if (rpcError) {
      console.error('RPC function error:', {
        requestId,
        error: rpcError,
        barcode,
        device_id,
        status: selectedStatus,
        timestamp: new Date().toISOString()
      });
      
      // Handle specific error types
      if (rpcError.code === '23505') { // Unique constraint violation
        return NextResponse.json({ 
          error: 'Duplicate barcode submission detected. Please wait before submitting again.' 
        }, { status: 409 });
      }
      
      return NextResponse.json({ 
        error: 'Database operation failed. Please try again.' 
      }, { status: 500 });
    }

    const processingTime = Date.now() - startTime;
    
    console.log('Barcode operation completed successfully:', {
      requestId,
      result,
      processingTime: `${processingTime}ms`,
      timestamp: new Date().toISOString()
    });

    // Return the result with appropriate status code
    const statusCode = result.operation === 'created' ? 201 : 200;
    return NextResponse.json(result, { status: statusCode });

  } catch (error) {
    const processingTime = Date.now() - startTime;
    
    console.error('Barcode POST request failed:', {
      requestId,
      error: error.message,
      stack: error.stack,
      processingTime: `${processingTime}ms`,
      timestamp: new Date().toISOString()
    });
    
    return NextResponse.json({ 
      error: 'Internal server error. Please try again later.' 
    }, { status: 500 });
  }
}